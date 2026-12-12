from typing import Literal
from pydantic import BaseModel, Field, field_validator, model_validator

Severity = Literal["ERROR", "WARN", "INFO"]
Confidence = Literal["High", "Medium", "Low"]
TimeWindow = Literal["15m", "1h", "6h", "24h", "all"]
ValidationStatus = Literal["GROUNDED", "REVIEW_REQUIRED"]


class TimelineItem(BaseModel):
    time: str = Field(..., min_length=1)
    severity: Severity
    event: str = Field(..., min_length=1)


class RootCauseItem(BaseModel):
    rank: int = Field(..., ge=1)
    hypothesis: str = Field(..., min_length=1)
    confidence: Confidence
    evidence: list[str] = Field(default_factory=list)


class AnalysisResult(BaseModel):
    timeline: list[TimelineItem]
    root_causes: list[RootCauseItem] = Field(..., min_length=1)
    next_steps: list[str] = Field(..., min_length=1)

    @model_validator(mode="after")
    def validate_ranks(self) -> "AnalysisResult":
        ranks = [item.rank for item in self.root_causes]
        if len(set(ranks)) != len(ranks):
            raise ValueError("root_causes ranks must be unique")
        if sorted(ranks) != list(range(1, len(ranks) + 1)):
            raise ValueError("root_causes ranks must start at 1 and be contiguous")
        return self


class AnalyzeRequest(BaseModel):
    logs: str
    service: str = Field(default="payments-api", max_length=120)
    window: TimeWindow = "1h"
    top_n: int = Field(default=15, ge=1, le=50)
    source_type: Literal["pasted", "upload", "sample"] = "pasted"
    sample_id: str | None = Field(default=None, max_length=100)

    @field_validator("logs")
    @classmethod
    def check_non_empty_logs(cls, value: str) -> str:
        if not value or not value.strip():
            raise ValueError("logs cannot be empty or whitespace-only")
        return value


class ValidationReport(BaseModel):
    is_valid: bool
    status: ValidationStatus
    errors: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
