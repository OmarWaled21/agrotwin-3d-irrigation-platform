"""Domain-specific exceptions for hydraulic safety and simulation."""


class AgroTwinError(Exception):
    """Base exception for all AgroTwin domain errors."""


class HydraulicTransitionError(AgroTwinError):
    """Raised when an invalid hydraulic FSM transition is attempted."""


class HydraulicInvariantError(AgroTwinError):
    """Raised when a hydraulic safety invariant (zero-deadhead or water-hammer) is violated."""


class FertigationSafetyError(AgroTwinError):
    """Raised when fertigation safety interlocks block dosing."""


class ZoneNotFoundError(AgroTwinError):
    """Raised when a referenced irrigation zone does not exist."""


class EmergencyStopActiveError(AgroTwinError):
    """Raised when an operation is blocked due to an active emergency stop."""
