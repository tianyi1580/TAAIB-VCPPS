from __future__ import annotations

import json
from collections import Counter
from pathlib import Path
from typing import Iterable, Iterator

from taaib_workbench.domain.enums import SourceCode
from .models import MatrixMetadata, MatrixQuestion


DEFAULT_MATRIX_PATH = Path(__file__).parent / "data" / "question_matrix_v2.json"


class QuestionMatrix:
    def __init__(self, metadata: MatrixMetadata, questions: Iterable[MatrixQuestion]) -> None:
        self.metadata = metadata
        self.questions = list(questions)
        self._by_id = {q.id: q for q in self.questions}
        self._by_text = {self.normalize_text(q.question): q for q in self.questions}
        self.validate()

    @staticmethod
    def normalize_text(value: str) -> str:
        return " ".join(value.strip().lower().split())

    def validate(self) -> None:
        if len(self.questions) != 100:
            raise ValueError(f"Version 2 matrix must contain 100 questions; found {len(self.questions)}")
        if len(self._by_id) != len(self.questions):
            raise ValueError("Question IDs must be unique")
        if len(self._by_text) != len(self.questions):
            raise ValueError("Question text must be unique for deterministic fixture lookup")
        expected_ids = [f"Q{i:03d}" for i in range(1, 101)]
        actual_ids = [q.id for q in self.questions]
        if actual_ids != expected_ids:
            raise ValueError("Question IDs must be ordered Q001 through Q100")
        if any(SourceCode.AAS not in q.expected_set for q in self.questions):
            raise ValueError("Version 2 matrix expects AAS context on every row")

    def by_id(self, case_id: str) -> MatrixQuestion:
        return self._by_id[case_id]

    def by_question(self, question: str) -> MatrixQuestion:
        return self._by_text[self.normalize_text(question)]

    def categories(self) -> list[str]:
        return sorted({q.category for q in self.questions})

    def profile_counts(self) -> Counter[str]:
        return Counter("+".join(s.value for s in q.expected_sources) for q in self.questions)

    def __iter__(self) -> Iterator[MatrixQuestion]:
        return iter(self.questions)

    def __len__(self) -> int:
        return len(self.questions)


def load_question_matrix(path: str | Path | None = None) -> QuestionMatrix:
    target = Path(path) if path else DEFAULT_MATRIX_PATH
    payload = json.loads(target.read_text(encoding="utf-8"))
    metadata = MatrixMetadata(
        schema_version=payload["schema_version"],
        deck=payload["deck"],
        deck_version=payload["deck_version"],
        purpose=payload["purpose"],
        source_codes=payload["source_codes"],
    )
    questions = [MatrixQuestion.model_validate(q) for q in payload["questions"]]
    return QuestionMatrix(metadata, questions)
