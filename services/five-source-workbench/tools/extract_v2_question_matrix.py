#!/usr/bin/env python3
"""Extract the 100-question matrix from the Version 2 development deck.

This is a maintainer utility, not a runtime dependency. It requires python-pptx.
The generated JSON is committed under backend/src/taaib_workbench/regression/data and testdata.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from pptx import Presentation

EMU_PER_INCH = 914400
SOURCE_X = {"A": 7.59, "T": 7.87, "D": 8.15, "R": 8.43, "E": 8.71}
COLUMN_X = {
    "id": 0.44,
    "category": 0.94,
    "persona": 1.99,
    "question": 2.99,
    "rationale": 8.99,
}
TOLERANCE = 0.08


def _inch(value: int) -> float:
    return value / EMU_PER_INCH


def _near(a: float, b: float) -> bool:
    return abs(a - b) <= TOLERANCE


def _text_shapes(slide):
    for shape in slide.shapes:
        text = getattr(shape, "text", "").strip()
        if text:
            yield _inch(shape.left), _inch(shape.top), text.replace("\n", " ").strip()


def _find(slide, x: float, y: float) -> str:
    matches = [text for sx, sy, text in _text_shapes(slide) if _near(sx, x) and _near(sy, y)]
    if len(matches) != 1:
        raise RuntimeError(f"Expected exactly one text shape at x={x}, y={y}; found {matches!r}")
    return matches[0]


def extract(deck: Path) -> dict[str, Any]:
    prs = Presentation(str(deck))
    matrix_slides = []
    for slide_no, slide in enumerate(prs.slides, start=1):
        title = next((text for _, _, text in _text_shapes(slide) if text.startswith("Question matrix ")), None)
        if title:
            matrix_slides.append((slide_no, slide, title))
    if len(matrix_slides) != 20:
        raise RuntimeError(f"Expected 20 matrix slides; found {len(matrix_slides)}")

    questions = []
    for slide_no, slide, _title in matrix_slides:
        row_ids = sorted(
            [(sy, text) for sx, sy, text in _text_shapes(slide) if _near(sx, COLUMN_X["id"]) and text.startswith("Q")],
            key=lambda item: item[0],
        )
        if len(row_ids) != 5:
            raise RuntimeError(f"Slide {slide_no}: expected five question rows; found {len(row_ids)}")
        for y, qid in row_ids:
            expected = [code for code, x in SOURCE_X.items() if _find(slide, x, y).upper() == "Y"]
            questions.append({
                "id": qid,
                "category": _find(slide, COLUMN_X["category"], y),
                "persona": _find(slide, COLUMN_X["persona"], y),
                "question": _find(slide, COLUMN_X["question"], y),
                "expected_sources": expected,
                "selection_rationale": _find(slide, COLUMN_X["rationale"], y),
                "deck_slide": slide_no,
            })

    ids = [q["id"] for q in questions]
    if len(questions) != 100 or len(set(ids)) != 100:
        raise RuntimeError("Question matrix extraction did not produce 100 unique rows")

    return {
        "schema_version": "1.0",
        "deck": deck.name,
        "deck_version": "Version 2",
        "purpose": "Test and training instrument for five-source orchestration; expected selections are starting expectations, not a chatbot script.",
        "source_codes": {"A": "AAS", "T": "Telemetry", "D": "Descriptive AI + GRASP", "R": "RAG Documents", "E": "ERP APIs"},
        "questions": questions,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("deck", type=Path)
    ap.add_argument("output", type=Path)
    args = ap.parse_args()
    data = extract(args.deck)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {len(data['questions'])} questions to {args.output}")


if __name__ == "__main__":
    main()
