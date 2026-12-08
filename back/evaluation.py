from pydantic import BaseModel, Field


class PresentationEvaluation(BaseModel):
    score: int = Field(ge=0, le=100)
    feedback: str = Field(min_length=1, max_length=1000)


def parse_evaluation_response(content: str) -> PresentationEvaluation:
    return PresentationEvaluation.model_validate_json(content)
