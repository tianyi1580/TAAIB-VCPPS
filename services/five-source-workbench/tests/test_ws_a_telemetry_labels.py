from taaib_workbench.integration.ws_a_telemetry import _machine_label


def test_machine_name_is_shown_next_to_the_id():
    assert _machine_label("Rotary Rinser", "P1M1") == "Rotary Rinser (P1M1)"


def test_only_the_id_or_only_the_name():
    assert _machine_label(None, "P1M1") == "P1M1"
    assert _machine_label("p1m1", "P1M1") == "P1M1"
    assert _machine_label("Rotary Rinser", None) == "Rotary Rinser"
    assert _machine_label(None, None) == ""
