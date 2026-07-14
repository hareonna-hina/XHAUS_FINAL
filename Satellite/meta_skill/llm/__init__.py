"""Provider-neutral LLM clients used by model-driven Satellite stages."""

from .openai_compatible import (
    OpenAICompatibleCodeGenerationClient,
    OpenAICompatibleLLMError,
    code_generation_client_from_environment,
)

__all__ = [
    "OpenAICompatibleCodeGenerationClient",
    "OpenAICompatibleLLMError",
    "code_generation_client_from_environment",
]

