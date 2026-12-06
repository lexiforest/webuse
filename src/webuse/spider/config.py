from collections.abc import Callable
from typing import Any

from pydantic import ConfigDict, Field, field_validator

from ..dedupe import RequestDedupeConfig
from ..agent import AgentLimits
from ..extract.schema import ExtractionRules
from ..models import WebuseModel


class ProjectConfig(WebuseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True, extra="forbid")

    name: str | None = None
    cron: str = ""
    crawl_command: str = ""
    user_agent: str | None = None
    llm: dict[str, Any] = Field(default_factory=dict)
    robots_txt: bool | None = None
    concurrency: int | None = Field(default=None, ge=1, strict=True)
    per_domain: int | None = Field(default=None, ge=1, strict=True)
    log: dict[str, Any] = Field(default_factory=dict)
    spiders: dict[str, Any] = Field(default_factory=dict)


class SpiderConfig(WebuseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True, extra="forbid")

    name: str | None = None
    start_urls: Any = None
    goal: str | None = None
    limits: AgentLimits | None = None
    pages: Any = None
    max_depth: int | None = None
    max_requests: int | None = None
    concurrency: int | None = Field(default=None, ge=1)
    per_domain: int | None = Field(default=None, ge=1)
    dedupe: bool | RequestDedupeConfig | None = None
    robots_txt: bool | None = None
    user_agent: str | None = None
    allowed_domains: Any = None
    request_defaults: dict[str, Any] | None = None
    same_domain: bool = False
    pipelines: list[Any] = Field(default_factory=list)


class EffectiveSpiderSettings(WebuseModel):
    name: str | None = None
    start_urls: Any = ()
    follow: Any = None
    pages: Any = None
    extract: ExtractionRules | Callable[..., Any] | None = None
    max_depth: int = 0
    max_requests: int | None = None
    concurrency: int = Field(default=10, ge=1)
    per_domain: int | None = Field(default=None, ge=1)
    dedupe: bool | RequestDedupeConfig = True
    robots_txt: bool = False
    user_agent: str = "webuse"
    allowed_domains: Any = None
    request_defaults: dict[str, Any] | None = None


class EffectiveAgenticSettings(EffectiveSpiderSettings):
    max_depth: int | None = None
    goal: str = Field(min_length=1)
    limits: AgentLimits

    @field_validator("goal")
    @classmethod
    def validate_goal(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("goal must not be blank")
        return value


__all__ = ["EffectiveSpiderSettings", "ProjectConfig", "SpiderConfig"]
