"""Serve the schedule card that ships with the integration, and load it when asked to.

The card is opt-in: it is only added to the frontend while a loaded entry has the
"Load the schedule card" option on. The file itself is always served, so a dashboard
resource pointing at ``CARD_URL`` also works.
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
from pathlib import Path

from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant

from .const import CONF_SCHEDULE_CARD, DEFAULT_SCHEDULE_CARD, DOMAIN

CARD_FILE = Path(__file__).parent / "frontend" / "alexa-thermostat-schedule-card.js"
CARD_URL = f"/{DOMAIN}/alexa-thermostat-schedule-card.js"
DATA_CARD = f"{DOMAIN}_card"


@dataclass
class _CardState:
    url: str  # CARD_URL with the content hash, as added to the frontend
    loaded: bool = False


def _fingerprint() -> str:
    return hashlib.sha256(CARD_FILE.read_bytes()).hexdigest()[:12]


def card_enabled(entry: ConfigEntry) -> bool:
    """Return True when an entry asks for the schedule card."""
    return bool(entry.options.get(CONF_SCHEDULE_CARD, DEFAULT_SCHEDULE_CARD))


async def async_update_card(hass: HomeAssistant, setting_up: ConfigEntry | None = None) -> None:
    """Serve the card once per run, and load or unload it to match the options.

    Called when an entry is set up (``setting_up``, not yet in the LOADED state)
    and after one is unloaded. The script is global, so it stays loaded while
    any loaded entry wants it. Routes cannot be removed, so the static path is
    registered once however often entries reload. The query string changes with
    the file's content, so browsers never keep a stale card.
    """
    card: _CardState | None = hass.data.get(DATA_CARD)
    if card is None:
        await hass.http.async_register_static_paths(
            [StaticPathConfig(CARD_URL, str(CARD_FILE), cache_headers=True)]
        )
        version = await hass.async_add_executor_job(_fingerprint)
        card = hass.data[DATA_CARD] = _CardState(f"{CARD_URL}?v={version}")

    entries = [
        entry
        for entry in hass.config_entries.async_entries(DOMAIN)
        if entry.state is ConfigEntryState.LOADED and entry is not setting_up
    ]
    if setting_up is not None:
        entries.append(setting_up)
    wanted = any(card_enabled(entry) for entry in entries)

    if wanted == card.loaded or "frontend" not in hass.config.components:
        return
    # Imported here: the frontend is an after-dependency, absent in headless setups.
    from homeassistant.components.frontend import add_extra_js_url, remove_extra_js_url

    if wanted:
        add_extra_js_url(hass, card.url)
    else:
        remove_extra_js_url(hass, card.url)
    card.loaded = wanted
