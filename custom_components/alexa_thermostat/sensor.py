"""Schedule period sensor for Alexa thermostats."""

from __future__ import annotations

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .api import ActivityType, ThermostatDevice, ThermostatState
from .coordinator import AlexaThermostatConfigEntry, AlexaThermostatCoordinator
from .entity import AlexaThermostatEntity, async_add_entities_from_state

PARALLEL_UPDATES = 0


async def async_setup_entry(
    hass: HomeAssistant,
    entry: AlexaThermostatConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the schedule period sensor to thermostats that have a schedule."""
    async_add_entities_from_state(entry, async_add_entities, _sensors)


def _sensors(
    coordinator: AlexaThermostatCoordinator, device: ThermostatDevice, state: ThermostatState
) -> list[SensorEntity]:
    if state.schedule_enabled is None:
        return []
    return [AlexaSchedulePeriodSensor(coordinator, device)]


class AlexaSchedulePeriodSensor(AlexaThermostatEntity, SensorEntity):
    """The last schedule period the thermostat entered (home, away or sleep)."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = [activity.value.lower() for activity in ActivityType]

    def __init__(self, coordinator: AlexaThermostatCoordinator, device: ThermostatDevice) -> None:
        """Initialize the sensor."""
        super().__init__(coordinator, device, "schedule_period")

    @property
    def native_value(self) -> str | None:
        """Return the period."""
        state = self._state
        return state.activity.value.lower() if state and state.activity else None
