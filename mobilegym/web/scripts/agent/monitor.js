import { ActionType } from './actions.js';
import { PhoneOverlay } from './overlay.js';

const params = new URLSearchParams(location.search);
const taskId = params.get('task_id') || '';
const monitorToken = params.get('monitor_token') || '';
const apiBase = (params.get('api_base') || location.origin).replace(/\/+$/, '');

const $ = (id) => document.getElementById(id);
const overlay = new PhoneOverlay(() => $('agent-overlay'));
const steps = [];
let lastImage = '';

function setRunState(state) {
  document.body.dataset.agentRun = state;
}

function setHud(text, kind = 'running') {
  const hud = $('agent-hud');
  if (!hud) return;
  hud.dataset.kind = kind;
  $('agent-hud-text').textContent = String(text || '');
}

function setImage(image) {
  if (!image || !/^data:image\/(?:jpeg|png);base64,/.test(image)) return;
  lastImage = image;
  const shell = $('agent-live-screen');
  const img = $('agent-live-image');
  img.src = image;
  shell.dataset.active = 'true';
  shell.setAttribute('aria-hidden', 'false');
}

function actionFromEvent(event) {
  const type = String(event.action_type || '').toUpperCase();
  return Object.values(ActionType).includes(type)
    ? { type, data: event.action_data || {} }
    : { type: ActionType.NOOP, data: {} };
}

function actionLabel(action) {
  const data = action.data || {};
  const point = (value) => Array.isArray(value) ? value.map((n) => Math.round(Number(n))).join(',') : '?';
  if ([ActionType.CLICK, ActionType.DOUBLE_TAP, ActionType.LONG_PRESS].includes(action.type)) {
    return `${action.type} (${point(data.point)})`;
  }
  if ([ActionType.SWIPE, ActionType.DRAG].includes(action.type)) {
    return `${action.type} ${point(data.point1)} → ${point(data.point2)}`;
  }
  if (action.type === ActionType.TYPE) return `TYPE “${String(data.value || '').slice(0, 40)}”`;
  if (action.type === ActionType.AWAKE) return `OPEN ${String(data.value || '')}`;
  return action.type;
}

function showStep(step) {
  $('agent-narr-step').textContent = `Step ${step.step}`;
  $('agent-narr-action').textContent = actionLabel(step.action);
  $('agent-narr-action').dataset.type = step.action.type;
  $('agent-narr-think').textContent = step.thought || step.explain || step.summary || '';
}

function appendStep(event) {
  const step = {
    step: Number(event.step || steps.length + 1),
    action: actionFromEvent(event),
    thought: String(event.thought || ''),
    explain: String(event.explain || ''),
    summary: String(event.summary || ''),
    image: event.image || lastImage,
  };
  steps.push(step);
  showStep(step);
  setImage(step.image);

  const tick = document.createElement('span');
  tick.className = 'mg-narr-tick';
  tick.dataset.type = step.action.type;
  $('agent-narr-ticks').append(tick);
  $('agent-narr-count').textContent = `${steps.length} steps`;

  if (step.image) {
    const frame = document.createElement('button');
    frame.type = 'button';
    frame.className = 'mg-narr-frame';
    frame.dataset.step = String(step.step);
    frame.title = `Step ${step.step} · ${actionLabel(step.action)}`;
    const image = document.createElement('img');
    image.src = step.image;
    image.alt = `Screen at step ${step.step}`;
    const number = document.createElement('span');
    number.className = 'mg-narr-frame-num';
    number.textContent = String(step.step);
    frame.append(image, number);
    frame.addEventListener('click', () => {
      showStep(step);
      setImage(step.image);
    });
    $('agent-narr-timeline').append(frame);
  }
  overlay.play(step.action);
}

function finish(event, failed = false) {
  setRunState('done');
  overlay.end();
  const status = event.status || (failed ? 'failed' : 'completed');
  setHud(status, failed ? 'error' : status === 'cancelled' ? 'warn' : 'ok');
  $('agent-narr-action').textContent = status;
  $('agent-narr-action').dataset.type = failed ? ActionType.ABORT : ActionType.COMPLETE;
  if (event.message) {
    $('agent-answer').hidden = false;
    $('agent-answer').textContent = String(event.message);
  }
  setImage(event.image);
}

function handleEvent(type, event) {
  if (event.image) setImage(event.image);
  if (type === 'task') {
    setRunState('running');
    overlay.begin();
    setHud(event.status === 'queued' ? 'Task queued' : 'Agent running', 'running');
    $('agent-narr-think').textContent = event.instruction || 'Waiting for the first action…';
  } else if (type === 'step') {
    appendStep(event);
    setHud(`Step ${event.step}: ${event.action_type || 'ACTION'}`, 'running');
  } else if (type === 'frame') {
    setImage(event.image);
  } else if (type === 'done') {
    finish(event, false);
  } else if (type === 'error') {
    finish(event, true);
  }
}

function connect() {
  if (!taskId || !monitorToken) {
    setRunState('idle');
    setHud('No live task selected', 'idle');
    return;
  }
  setRunState('running');
  setHud('Connecting to XHAUS…', 'running');
  const url = new URL(`${apiBase}/api/gui/tasks/${encodeURIComponent(taskId)}/events`);
  url.searchParams.set('monitor_token', monitorToken);
  const source = new EventSource(url);
  for (const type of ['task', 'step', 'frame', 'done', 'error']) {
    source.addEventListener(type, (message) => {
      try {
        const event = JSON.parse(message.data);
        handleEvent(type, event);
        if (type === 'done' || type === 'error') source.close();
      } catch (error) {
        setHud(`Invalid live event: ${error.message}`, 'error');
      }
    });
  }
  source.onerror = () => {
    if (document.body.dataset.agentRun === 'done') return;
    setHud('Live connection interrupted; reconnecting…', 'warn');
  };
}

$('agent-narr-timeline-toggle')?.addEventListener('click', () => {
  const button = $('agent-narr-timeline-toggle');
  const open = button.getAttribute('aria-expanded') === 'true';
  button.setAttribute('aria-expanded', String(!open));
  $('agent-narr-timeline').hidden = open;
});

connect();
