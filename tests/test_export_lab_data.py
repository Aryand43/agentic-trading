"""The parts of the lab export that shape what people read."""

from examples.export_lab_data import _params, next_idea_note


def test_note_is_the_first_sentence_of_the_next_principle() -> None:
    insights = (
        "**Strengths:** Good hit rate.\n\n"
        "**Next-Strategy Principle:** Try a **longer** lookback. Then add volume."
    )
    assert next_idea_note(insights) == "Try a longer lookback."


def test_note_is_empty_when_the_agent_gave_none() -> None:
    assert next_idea_note(None) == ""
    assert next_idea_note("**Strengths:** Good hit rate.") == ""


def test_whole_number_settings_lose_their_decimals() -> None:
    assert _params('{"window": 50.0, "band_z": 1.254}') == {"window": 50, "band_z": 1.25}
    assert _params(float("nan")) == {}
