"""ExecRunner - 执行模式 (async)"""

import asyncio
import base64
import json
from typing import Any


_LIVE_EVENT_PREFIX = "__MOBILEGYM_LIVE__"
_LIVE_TEXT_LIMIT = 4000


def _live_image(obs) -> str:
    if obs is None:
        return ""
    image = obs.get_screenshot_bytes()
    if not image:
        return ""
    mime = "image/jpeg" if image[:2] == b"\xff\xd8" else "image/png"
    return f"data:{mime};base64,{base64.b64encode(image).decode('ascii')}"


def _json_safe(value: Any) -> Any:
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    if hasattr(value, "value"):
        return _json_safe(value.value)
    return str(value)


def _make_live_sink(enabled: bool):
    if not enabled:
        return None

    async def emit(event_type: str, **payload) -> None:
        if event_type == "done":
            stop_reason = getattr(payload.get("stop_reason"), "value", payload.get("stop_reason"))
            succeeded = bool(
                payload.get("finished")
                and not payload.get("truncated")
                and str(stop_reason or "").upper() == "COMPLETE"
            )
            if not succeeded:
                event_type = "error"
                payload["status"] = "failed"
                payload["message"] = payload.get("message") or f"GUI task stopped: {stop_reason or 'INCOMPLETE'}"
        event = {"type": event_type, **_json_safe(payload)}
        for field in ("thought", "explain", "summary", "message"):
            if field in event:
                event[field] = str(event[field] or "")[:_LIVE_TEXT_LIMIT]
        print(f"{_LIVE_EVENT_PREFIX}{json.dumps(event, ensure_ascii=False, separators=(',', ':'))}", flush=True)

    return emit

from bench_env.runner.base import BaseRunner, Controller
from bench_env.task import BaseTask, JudgeInput
from bench_env.logger import add_log_file


class ExecTask(BaseTask):
    """
    Simple task for exec mode (no evaluation).
    
    Used by ExecRunner to run arbitrary instructions without judging.
    """
    templates = []
    apps = []
    
    def __init__(self, instruction: str):
        super().__init__(task_name=instruction)
    
    def is_successful(self, input: JudgeInput) -> bool:
        # Exec mode doesn't evaluate
        return True


def _exec_succeeded(exec_result) -> bool:
    stop_reason = getattr(exec_result, "stop_reason", None)
    return bool(
        not getattr(exec_result, "error", None)
        and getattr(exec_result, "finished", False)
        and not getattr(exec_result, "truncated", False)
        and str(getattr(stop_reason, "value", stop_reason) or "").upper() == "COMPLETE"
    )


class ExecRunner(BaseRunner):
    """执行指令，不评判"""

    def __init__(self, env, agent, instruction: str, max_steps=20, verbose=True, recorder=None, progress_callback=None, loop_detect=0):
        self.env, self.agent, self.instruction = env, agent, instruction
        self.max_steps, self.verbose = max_steps, verbose
        self.recorder = recorder
        self.progress_callback = progress_callback
        self.loop_detect = loop_detect

    @classmethod
    async def from_args(cls, args):
        from bench_env import factory
        from bench_env.config import RunnerConfig
        
        config = RunnerConfig.from_args(args)
        recorder = factory.create_recorder(config)
        llm = factory.create_llm(config) if config.agent != "human" else None
        agent = factory.create_agent(config, llm)
        env = await factory.create_env(config)

        # Start run recording (Exec still benefits from trajectories)
        recorder.start_run(
            agent=factory.get_agent_name(config),
            model_name=config.model_name,
            extra_meta=cls.build_run_meta(config),
        )
        if recorder.run_dir:
            add_log_file(recorder.run_dir / "console.log")
        return cls(
            env,
            agent,
            args.exec,
            config.max_steps,
            not config.quiet,
            recorder,
            _make_live_sink(bool(getattr(args, "live_events", False))),
            config.loop_detect,
        )

    async def run(self) -> int:
        if self.verbose:
            print(f"\n[Exec] {self.instruction}")

        task = ExecTask(self.instruction)
        try:
            run_dir = self.recorder.run_dir if self.recorder else None
            exec_result, _init_obs, _last_obs, _episode, _task = await Controller.run_loop(
                self.env,
                self.agent,
                task,
                max_steps=self.max_steps,
                recorder=self.recorder,
                loop_threshold=self.loop_detect,
                progress_callback=self.progress_callback,
            )

            if self.verbose:
                for t in exec_result.trace:
                    print(f"[Step {t['step']}] {t['action_type']}: {t['data']}")
                if exec_result.error:
                    print(f"[ERROR] {exec_result.error}")
                elif exec_result.stop_reason:
                    print(f"[STOP] {exec_result.stop_reason}")
                if run_dir:
                    print(f"[OUTPUT] {run_dir}")
            return 0 if _exec_succeeded(exec_result) else 2
        finally:
            if self.recorder:
                self.recorder.finish_run()
            await self.env.close()
