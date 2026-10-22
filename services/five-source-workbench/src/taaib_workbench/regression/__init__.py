"""Development/acceptance harness for the Version 2 100-question source matrix.

Nothing in this package participates in production source selection. It exists to
exercise and verify the deployed Director/workbench contracts with repeatable inputs.
"""
from .matrix import QuestionMatrix, load_question_matrix
from .models import (
    CaseResult,
    MatrixQuestion,
    RegressionReport,
    SelectionWaiver,
    SimulationMode,
    SimulationScenario,
)

__all__ = [
    "CaseResult",
    "MatrixQuestion",
    "QuestionMatrix",
    "RegressionReport",
    "SelectionWaiver",
    "SimulationMode",
    "SimulationScenario",
    "load_question_matrix",
]
