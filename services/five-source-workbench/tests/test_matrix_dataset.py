from taaib_workbench.regression.matrix import load_question_matrix


def test_version2_matrix_is_complete_and_ordered():
    matrix = load_question_matrix()
    assert len(matrix) == 100
    assert matrix.questions[0].id == "Q001"
    assert matrix.questions[-1].id == "Q100"
    assert matrix.by_id("Q001").question.startswith("What is the correct startup procedure")
    assert matrix.by_id("Q100").expected_sources == ["A", "T", "D", "R", "E"]


def test_normalized_profile_distribution_matches_version2_rows():
    matrix = load_question_matrix()
    assert matrix.profile_counts() == {
        "A": 2,
        "A+D+E": 9,
        "A+D+R+E": 2,
        "A+E": 14,
        "A+R": 8,
        "A+R+E": 10,
        "A+T": 3,
        "A+T+D": 7,
        "A+T+D+E": 13,
        "A+T+D+R": 5,
        "A+T+D+R+E": 18,
        "A+T+E": 5,
        "A+T+R": 1,
        "A+T+R+E": 3,
    }
