"""Tests for serving the schedule card and loading it only when the option is on.

The card's own logic is tested with Node: tests/frontend/schedule_card.test.mjs.
"""

from __future__ import annotations

from collections.abc import Generator
from unittest.mock import AsyncMock, MagicMock, patch

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.alexa_thermostat.card import (
    CARD_FILE,
    CARD_URL,
    DATA_CARD,
    async_update_card,
)
from custom_components.alexa_thermostat.const import CONF_SCHEDULE_CARD, DOMAIN


@pytest.fixture
def frontend(hass: HomeAssistant) -> Generator[tuple[MagicMock, MagicMock]]:
    """Mock the HTTP server and the frontend's extra module list."""
    hass.http = MagicMock(async_register_static_paths=AsyncMock())
    hass.config.components.add("frontend")
    with (
        patch("homeassistant.components.frontend.add_extra_js_url") as add,
        patch("homeassistant.components.frontend.remove_extra_js_url") as remove,
    ):
        yield add, remove


def _entry(hass: HomeAssistant, card: bool | None, state: ConfigEntryState) -> MockConfigEntry:
    options = {} if card is None else {CONF_SCHEDULE_CARD: card}
    entry = MockConfigEntry(domain=DOMAIN, options=options, state=state)
    entry.add_to_hass(hass)
    return entry


async def test_card_file_ships_with_the_integration() -> None:
    """The served file exists and defines the card type the README documents."""
    source = CARD_FILE.read_text(encoding="utf-8")
    assert 'customElements.define("alexa-thermostat-schedule-card"' in source
    assert '"set_schedule"' in source


async def test_card_is_off_by_default(
    hass: HomeAssistant, frontend: tuple[MagicMock, MagicMock]
) -> None:
    """An entry without the option serves the file but adds nothing to the frontend."""
    add, remove = frontend
    entry = _entry(hass, None, ConfigEntryState.SETUP_IN_PROGRESS)
    await async_update_card(hass, setting_up=entry)

    hass.http.async_register_static_paths.assert_awaited_once()
    (config,) = hass.http.async_register_static_paths.await_args.args[0]
    assert config.url_path == CARD_URL
    assert config.path == str(CARD_FILE)
    add.assert_not_called()
    remove.assert_not_called()


async def test_card_is_loaded_when_the_option_is_on(
    hass: HomeAssistant, frontend: tuple[MagicMock, MagicMock]
) -> None:
    """The option adds the versioned module once, however often entries set up."""
    add, _ = frontend
    entry = _entry(hass, True, ConfigEntryState.SETUP_IN_PROGRESS)
    await async_update_card(hass, setting_up=entry)
    await async_update_card(hass, setting_up=entry)

    hass.http.async_register_static_paths.assert_awaited_once()
    add.assert_called_once()
    url = add.call_args.args[1]
    assert url.startswith(f"{CARD_URL}?v=")
    assert len(url) > len(CARD_URL) + 3


async def test_card_is_removed_when_no_loaded_entry_wants_it(
    hass: HomeAssistant, frontend: tuple[MagicMock, MagicMock]
) -> None:
    """Unloading the last entry with the option removes the module again."""
    add, remove = frontend
    entry = _entry(hass, True, ConfigEntryState.SETUP_IN_PROGRESS)
    await async_update_card(hass, setting_up=entry)
    entry.mock_state(hass, ConfigEntryState.NOT_LOADED)
    await async_update_card(hass)

    remove.assert_called_once_with(hass, add.call_args.args[1])
    assert hass.data[DATA_CARD].loaded is False


async def test_card_stays_while_another_entry_wants_it(
    hass: HomeAssistant, frontend: tuple[MagicMock, MagicMock]
) -> None:
    """The script is global: one loaded entry with the option keeps it."""
    add, remove = frontend
    _entry(hass, True, ConfigEntryState.LOADED)
    other = _entry(hass, False, ConfigEntryState.SETUP_IN_PROGRESS)
    await async_update_card(hass, setting_up=other)
    other.mock_state(hass, ConfigEntryState.NOT_LOADED)
    await async_update_card(hass)

    add.assert_called_once()
    remove.assert_not_called()


async def test_card_is_not_loaded_without_the_frontend(hass: HomeAssistant) -> None:
    """Headless setups (no frontend) still serve the file but load nothing."""
    hass.http = MagicMock(async_register_static_paths=AsyncMock())
    entry = _entry(hass, True, ConfigEntryState.SETUP_IN_PROGRESS)
    with patch("homeassistant.components.frontend.add_extra_js_url") as add:
        await async_update_card(hass, setting_up=entry)

    hass.http.async_register_static_paths.assert_awaited_once()
    add.assert_not_called()


async def test_setup_and_unload_update_the_card(
    hass: HomeAssistant,
    mock_config_entry: MockConfigEntry,
    mock_auth: MagicMock,
    mock_client: MagicMock,
) -> None:
    """Setting up an entry and unloading it both bring the card in line with the options."""
    mock_config_entry.add_to_hass(hass)
    with patch("custom_components.alexa_thermostat.async_update_card", AsyncMock()) as update:
        assert await hass.config_entries.async_setup(mock_config_entry.entry_id)
        await hass.async_block_till_done()
        update.assert_awaited_once_with(hass, setting_up=mock_config_entry)

        assert await hass.config_entries.async_unload(mock_config_entry.entry_id)
        await hass.async_block_till_done()
    assert update.await_args_list[-1].args == (hass,)
