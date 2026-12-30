export function signedCurvatureFromPoints(before, center, after) {
  const firstX = center.x - before.x;
  const firstZ = center.z - before.z;
  const secondX = after.x - center.x;
  const secondZ = after.z - center.z;
  const chordX = after.x - before.x;
  const chordZ = after.z - before.z;
  const firstLength = Math.hypot(firstX, firstZ);
  const secondLength = Math.hypot(secondX, secondZ);
  const chordLength = Math.hypot(chordX, chordZ);
  if (firstLength <= 1e-6 || secondLength <= 1e-6 || chordLength <= 1e-6) return 0;

  const cross = firstX * secondZ - firstZ * secondX;
  const curvature = 2 * cross / (firstLength * secondLength * chordLength);
  return Number.isFinite(curvature) ? curvature : 0;
}

export function curvatureLimitedSpeed(designSpeedMps, curvature, lateralAcceleration) {
  if (![designSpeedMps, curvature, lateralAcceleration].every(Number.isFinite) ||
    designSpeedMps < 0 || lateralAcceleration < 0) {
    throw new RangeError('Los parámetros de velocidad y curvatura deben ser finitos y no negativos.');
  }
  if (designSpeedMps === 0 || lateralAcceleration === 0) return 0;
  if (Math.abs(curvature) <= 1e-6) return designSpeedMps;
  return Math.min(designSpeedMps, Math.sqrt(lateralAcceleration / Math.abs(curvature)));
}

export function speedWithDesignAndCurveLimit(
  designSpeedMps,
  configuredMaxSpeedMps,
  curvature,
  lateralAcceleration
) {
  const configuredSpeed = Number.isFinite(configuredMaxSpeedMps)
    ? configuredMaxSpeedMps
    : designSpeedMps;
  return curvatureLimitedSpeed(configuredSpeed, curvature, lateralAcceleration);
}

export function designLimitedSpeedMps(configuredSpeedMps, designSpeedMps) {
  if (!Number.isFinite(configuredSpeedMps) || configuredSpeedMps < 0 ||
    (designSpeedMps !== null &&
      designSpeedMps !== undefined &&
      (!Number.isFinite(designSpeedMps) || designSpeedMps < 0))) {
    throw new RangeError('Las velocidades configurada y de diseño deben ser finitas y no negativas.');
  }
  return Number.isFinite(designSpeedMps) && designSpeedMps > 0
    ? Math.min(configuredSpeedMps, designSpeedMps)
    : configuredSpeedMps;
}

export function lateralGripLimitMps2(
  frictionCoefficient,
  longitudinalDecelerationMps2 = 0
) {
  if (![frictionCoefficient, longitudinalDecelerationMps2].every(Number.isFinite) ||
    frictionCoefficient <= 0 || longitudinalDecelerationMps2 < 0) {
    throw new RangeError('La adherencia y la desaceleración deben ser finitas y válidas.');
  }
  const totalGrip = frictionCoefficient * 9.81;
  return Math.sqrt(Math.max(
    0,
    totalGrip ** 2 - longitudinalDecelerationMps2 ** 2
  ));
}

export function vehicleExceedsLateralGrip(
  speedMps,
  curvaturePerMeter,
  lateralGripLimitMps2
) {
  if (![speedMps, curvaturePerMeter, lateralGripLimitMps2]
    .every(Number.isFinite) ||
    speedMps < 0 || lateralGripLimitMps2 < 0) {
    throw new RangeError('La velocidad, curvatura y adherencia lateral deben ser finitas y válidas.');
  }
  return speedMps ** 2 * Math.abs(curvaturePerMeter) >
    lateralGripLimitMps2 + 0.05;
}

export function trafficAssignedLaneOffsetBounds(
  minimumOffsetMeters,
  maximumOffsetMeters,
  laneSide,
  vehicleHalfWidthMeters
) {
  if (![minimumOffsetMeters, maximumOffsetMeters, laneSide,
    vehicleHalfWidthMeters].every(Number.isFinite) ||
    minimumOffsetMeters > maximumOffsetMeters ||
    ![-1, 1].includes(laneSide) || vehicleHalfWidthMeters < 0) {
    throw new RangeError('Los límites y el lado del carril asignado deben ser válidos.');
  }
  const bounds = laneSide > 0
    ? {
      min: Math.max(minimumOffsetMeters, vehicleHalfWidthMeters),
      max: maximumOffsetMeters
    }
    : {
      min: minimumOffsetMeters,
      max: Math.min(maximumOffsetMeters, -vehicleHalfWidthMeters)
    };
  return bounds.min <= bounds.max ? bounds : null;
}

export function vehicleCrossesAssignedLaneBoundary(
  centerOffsetMeters,
  dividerOffsetMeters,
  laneSide,
  vehicleHalfEnvelopeMeters
) {
  if (![centerOffsetMeters, dividerOffsetMeters, laneSide,
    vehicleHalfEnvelopeMeters].every(Number.isFinite) ||
    ![-1, 1].includes(laneSide) || vehicleHalfEnvelopeMeters < 0) {
    throw new RangeError('La posición y la envolvente respecto al límite del carril deben ser válidas.');
  }
  return laneSide > 0
    ? centerOffsetMeters - vehicleHalfEnvelopeMeters < dividerOffsetMeters
    : centerOffsetMeters + vehicleHalfEnvelopeMeters > dividerOffsetMeters;
}

export function trafficCurvatureProbeDistanceMeters(wheelbaseMeters, lengthMeters) {
  if (![wheelbaseMeters, lengthMeters].every(Number.isFinite) ||
    wheelbaseMeters <= 0 || lengthMeters <= 0) {
    throw new RangeError('La batalla y la longitud deben ser finitas y positivas.');
  }
  return Math.min(5, Math.max(2, wheelbaseMeters * 1.1, lengthMeters * 0.45));
}

export function curveOutsideOffsetMeters(wheelbaseMeters, curvature, direction) {
  if (![wheelbaseMeters, curvature, direction].every(Number.isFinite) ||
    wheelbaseMeters <= 0 || direction === 0) {
    throw new RangeError('La batalla, la curvatura y el sentido deben ser finitos y válidos.');
  }
  if (Math.abs(curvature) <= 1e-6) return 0;
  const radius = 1 / Math.abs(curvature);
  const innerRadius = Math.sqrt(Math.max(0, radius ** 2 - wheelbaseMeters ** 2));
  const offtracking = radius - innerRadius;
  return -Math.sign(curvature * direction) * offtracking;
}

export function curveOpeningOffsetMeters(
  wheelbaseMeters,
  curvature,
  direction,
  maximumSteeringAngleRadians,
  openingRequired
) {
  if (![wheelbaseMeters, curvature, direction,
    maximumSteeringAngleRadians].every(Number.isFinite) ||
    wheelbaseMeters <= 0 || direction === 0 ||
    maximumSteeringAngleRadians <= 0 ||
    maximumSteeringAngleRadians >= Math.PI / 2 ||
    typeof openingRequired !== 'boolean') {
    throw new RangeError('Los parámetros para abrir la trayectoria deben ser válidos.');
  }
  if (!openingRequired || Math.abs(curvature) <= 1e-6) return 0;

  const radius = 1 / Math.abs(curvature);
  const minimumRadius = wheelbaseMeters /
    Math.tan(maximumSteeringAngleRadians);
  const steeringOpening = Math.max(0, minimumRadius - radius);
  const offtracking = Math.abs(
    curveOutsideOffsetMeters(wheelbaseMeters, curvature, direction)
  );
  return -Math.sign(curvature * direction) *
    Math.max(steeringOpening, offtracking);
}

export function sweptVehicleFootprintSamples(
  lengthMeters,
  widthMeters,
  curvature,
  direction,
  laneOffsetMeters,
  maximumStepMeters = 0.5
) {
  if (![lengthMeters, widthMeters, curvature, direction, laneOffsetMeters,
    maximumStepMeters].every(Number.isFinite) ||
    lengthMeters <= 0 || widthMeters <= 0 || direction === 0 ||
    maximumStepMeters <= 0) {
    throw new RangeError('Las dimensiones, curvatura, sentido y muestreo de la huella deben ser válidos.');
  }

  const sectionCount = Math.max(2, Math.ceil(lengthMeters / maximumStepMeters));
  const samples = [];
  for (let index = 0; index <= sectionCount; index++) {
    const longitudinalOffsetMeters = -lengthMeters / 2 +
      lengthMeters * index / sectionCount;
    for (const sideOffsetMeters of [-widthMeters / 2, widthMeters / 2]) {
      const localLateralOffset = laneOffsetMeters + sideOffsetMeters;
      const pathOffsetMeters = direction * longitudinalOffsetMeters;
      if (Math.abs(curvature) <= 1e-8) {
        samples.push({
          longitudinalOffsetMeters,
          stationOffsetMeters: pathOffsetMeters,
          lateralOffsetMeters: localLateralOffset
        });
        continue;
      }

      const curveSign = Math.sign(curvature);
      const radius = 1 / Math.abs(curvature);
      const radialDistance = Math.hypot(
        radius - curveSign * localLateralOffset,
        pathOffsetMeters
      );
      samples.push({
        longitudinalOffsetMeters,
        stationOffsetMeters:
          Math.atan2(
            curvature * pathOffsetMeters,
            1 - curvature * localLateralOffset
          ) / curvature,
        lateralOffsetMeters: curveSign * (radius - radialDistance)
      });
    }
  }
  return samples;
}

export function dg2018CurveWideningMeters(
  radiusMeters,
  laneCount,
  frontToRearAxleMeters,
  designSpeedKmh
) {
  if (![radiusMeters, laneCount, frontToRearAxleMeters, designSpeedKmh]
    .every(Number.isFinite) ||
    radiusMeters <= 0 ||
    !Number.isInteger(laneCount) ||
    laneCount < 1 ||
    frontToRearAxleMeters <= 0 ||
    radiusMeters <= frontToRearAxleMeters ||
    designSpeedKmh <= 0) {
    throw new RangeError('Radio, carriles, distancia L y velocidad deben ser válidos para calcular el sobreancho.');
  }

  const axleRatio = frontToRearAxleMeters / radiusMeters;
  const geometricWidening = frontToRearAxleMeters * axleRatio /
    (1 + Math.sqrt(1 - axleRatio ** 2));
  const widening = laneCount * geometricWidening +
    designSpeedKmh / (10 * Math.sqrt(radiusMeters));
  if (!Number.isFinite(widening)) {
    throw new RangeError('El sobreancho calculado no es finito.');
  }
  return widening;
}

export function inferLaneCountFromIntervals(intervals) {
  if (!Array.isArray(intervals)) {
    throw new RangeError('Los intervalos de carril deben ser un arreglo.');
  }

  const sortedIntervals = intervals.map(interval => {
    if (!Array.isArray(interval) ||
      interval.length !== 2 ||
      !interval.every(Number.isFinite)) {
      throw new RangeError('Cada intervalo de carril debe tener dos límites finitos.');
    }
    return [
      Math.min(interval[0], interval[1]),
      Math.max(interval[0], interval[1])
    ];
  })
    .filter(([start, end]) => end - start > 0.05)
    .sort((first, second) => first[0] - second[0]);
  const mergedIntervals = [];

  sortedIntervals.forEach(([start, end]) => {
    const previous = mergedIntervals[mergedIntervals.length - 1];
    if (previous && start < previous[1] - 0.05) {
      previous[1] = Math.max(previous[1], end);
    } else {
      mergedIntervals.push([start, end]);
    }
  });

  return mergedIntervals.length || null;
}

export function countVehiclesByDirection(directions) {
  if (!Array.isArray(directions)) {
    throw new TypeError('Los sentidos de circulación deben ser un arreglo.');
  }
  return directions.reduce((counts, direction) => {
    if (direction === 1) counts.outbound++;
    else if (direction === -1) counts.inbound++;
    else throw new RangeError('Cada sentido de circulación debe ser 1 o -1.');
    return counts;
  }, { outbound: 0, inbound: 0 });
}

export function clampTrafficStationToRange(station, startStation, endStation) {
  if (![station, startStation, endStation].every(Number.isFinite) ||
    endStation < startStation) return null;
  const roundingToleranceMeters = 0.005001;
  if (station < startStation - roundingToleranceMeters ||
    station > endStation + roundingToleranceMeters) return null;
  return Math.min(endStation, Math.max(startStation, station));
}

export function detectTrafficPassingBaySegments(
  sections,
  minimumWidthMeters,
  minimumLengthMeters,
  maximumSectionGapMeters = 5
) {
  if (!Array.isArray(sections) ||
    ![
      minimumWidthMeters,
      minimumLengthMeters,
      maximumSectionGapMeters
    ].every(Number.isFinite) ||
    minimumWidthMeters <= 0 ||
    minimumLengthMeters <= 0 ||
    maximumSectionGapMeters <= 0) {
    throw new RangeError('Las secciones y dimensiones mínimas de la plazoleta deben ser válidas.');
  }
  const sortedSections = sections.map(section => {
    if (!section ||
      ![section.station, section.min, section.max].every(Number.isFinite) ||
      section.max <= section.min) {
      throw new RangeError('Cada sección debe tener progresiva y límites de calzada válidos.');
    }
    return {
      station: section.station,
      width: section.max - section.min
    };
  })
    .sort((first, second) => first.station - second.station);
  const bays = [];
  let currentBay = null;

  const finishCurrentBay = () => {
    if (!currentBay ||
      currentBay.endStation - currentBay.startStation < minimumLengthMeters) return;
    bays.push({
      startStation: currentBay.startStation,
      endStation: currentBay.endStation,
      centerStation: (currentBay.startStation + currentBay.endStation) / 2,
      minimumWidthMeters: currentBay.minimumWidthMeters
    });
  };
  for (const section of sortedSections) {
    if (section.width < minimumWidthMeters) {
      finishCurrentBay();
      currentBay = null;
      continue;
    }
    if (!currentBay ||
      section.station - currentBay.lastStation > maximumSectionGapMeters) {
      finishCurrentBay();
      currentBay = {
        startStation: section.station,
        endStation: section.station,
        lastStation: section.station,
        minimumWidthMeters: section.width
      };
      continue;
    }
    currentBay.endStation = section.station;
    currentBay.lastStation = section.station;
    currentBay.minimumWidthMeters = Math.min(
      currentBay.minimumWidthMeters,
      section.width
    );
  }
  finishCurrentBay();
  return bays;
}

export function inferWheelbaseMetersFromAxles(frontAxlePositions, wheelAxlePositions) {
  if (!Array.isArray(frontAxlePositions) ||
    !Array.isArray(wheelAxlePositions) ||
    !frontAxlePositions.every(Number.isFinite) ||
    !wheelAxlePositions.every(Number.isFinite)) {
    throw new RangeError('Las posiciones de los ejes deben ser arreglos de valores finitos.');
  }
  if (frontAxlePositions.length < 1 || wheelAxlePositions.length < 3) return null;

  const frontAxleZ = frontAxlePositions.reduce((sum, z) => sum + z, 0) /
    frontAxlePositions.length;
  const rearPositions = wheelAxlePositions
    .filter(z => Math.abs(z - frontAxleZ) > 0.35)
    .sort((first, second) => first - second);
  if (rearPositions.length < 2) return null;

  const rearAxles = [];
  rearPositions.forEach(position => {
    const nearestAxle = rearAxles[rearAxles.length - 1];
    if (nearestAxle && Math.abs(
      position - nearestAxle.total / nearestAxle.count
    ) <= 0.35) {
      nearestAxle.total += position;
      nearestAxle.count++;
    } else {
      rearAxles.push({ total: position, count: 1 });
    }
  });
  const rearAxleZ = rearAxles.reduce(
    (sum, axle) => sum + axle.total / axle.count,
    0
  ) / rearAxles.length;
  const wheelbaseMeters = Math.abs(frontAxleZ - rearAxleZ);
  return wheelbaseMeters >= 1.2 && wheelbaseMeters <= 15
    ? wheelbaseMeters
    : null;
}

export function assessTrafficVehicleGeometry({
  dimensions,
  measuredWheelContactCount,
  requiredWheelContactCount,
  wheelbaseMeters,
  wheelbaseSource,
  frontAxleZ,
  rearAxleZ
}) {
  const dimensionValues = [
    dimensions?.width,
    dimensions?.height,
    dimensions?.length
  ];
  if (!dimensionValues.every(value => Number.isFinite(value) && value > 0) ||
    !Number.isInteger(measuredWheelContactCount) ||
    measuredWheelContactCount < 0 ||
    !Number.isInteger(requiredWheelContactCount) ||
    requiredWheelContactCount < 1 ||
    !Number.isFinite(wheelbaseMeters) ||
    wheelbaseMeters <= 0 ||
    typeof wheelbaseSource !== 'string') {
    throw new RangeError('Los datos de geometría del vehículo deben ser válidos.');
  }

  const warnings = [];
  if (measuredWheelContactCount < requiredWheelContactCount) {
    warnings.push('wheel-contacts-incomplete');
  }
  if (wheelbaseSource === 'estimated-from-length') {
    warnings.push('wheelbase-estimated');
  } else if (!['measured-wheel-contacts', 'configured'].includes(wheelbaseSource)) {
    warnings.push('wheelbase-unverified');
  }

  let frontOverhangMeters = null;
  let rearOverhangMeters = null;
  if (Number.isFinite(frontAxleZ) && Number.isFinite(rearAxleZ) &&
    measuredWheelContactCount >= requiredWheelContactCount) {
    frontOverhangMeters = dimensions.length / 2 + frontAxleZ;
    rearOverhangMeters = dimensions.length / 2 - rearAxleZ;
    if (frontOverhangMeters < -0.05 || rearOverhangMeters < -0.05) {
      warnings.push('axle-outside-envelope');
    }
  } else {
    warnings.push('axle-positions-unavailable');
  }

  return {
    status: warnings.length ? 'calibration-required' : 'verified',
    requiresCalibration: warnings.length > 0,
    measuredWheelContactCount,
    requiredWheelContactCount,
    wheelbaseMeters,
    wheelbaseSource,
    frontOverhangMeters,
    rearOverhangMeters,
    warnings
  };
}

export function planAutomaticVehicleManeuver(samples, parameters) {
  if (!Array.isArray(samples) || samples.length === 0 ||
    !parameters || ![
      parameters.wheelbaseMeters,
      parameters.lengthMeters,
      parameters.widthMeters,
      parameters.maximumSteeringAngleRadians
    ].every(Number.isFinite)) {
    throw new RangeError('Los datos de trayectoria y vehículo son necesarios para planificar la maniobra.');
  }

  const feasibility = evaluateVehicleTurnFeasibility(samples, parameters);
  if (feasibility.status === 'pass') {
    return {
      status: 'continuous',
      classification: 'apto-sin-maniobra',
      stationMeters: null,
      reversals: 0,
      steps: [{ action: 'advance', steeringDegrees: 0, description: 'Mantener el recorrido continuo.' }],
      minimumClearanceMeters: feasibility.minimumClearanceMeters,
      requiresOpposingLane: false
    };
  }

  const candidateStations = samples
    .filter(sample => Number.isFinite(sample.stationMeters) &&
      Number.isFinite(sample.curvature) &&
      Math.abs(sample.curvature) > 1e-5)
    .sort((first, second) =>
      Math.abs(second.curvature) - Math.abs(first.curvature));
  const stationMeters = feasibility.steeringLimitStationMeters ??
    feasibility.envelopeLimitStationMeters ??
    candidateStations[0]?.stationMeters ??
    null;
  const maximumSteeringDegrees = parameters.maximumSteeringAngleRadians * 180 / Math.PI;
  const reversals = Number.isFinite(feasibility.minimumClearanceMeters) &&
    feasibility.minimumClearanceMeters < -0.02
    ? 5
    : 1;
  const steps = [
    { action: 'stop', steeringDegrees: 0, description: 'Detenerse antes del giro crítico.' },
    { action: 'advance', steeringDegrees: maximumSteeringDegrees, description: 'Avanzar girando al límite para ampliar el radio efectivo.' }
  ];
  for (let attempt = 1; attempt <= reversals; attempt++) {
    steps.push({
      action: 'reverse',
      steeringDegrees: -maximumSteeringDegrees,
      description: `Intento ${attempt} de ${reversals}: retroceder con giro contrario sin invadir bordillos.`
    });
    steps.push({
      action: 'advance',
      steeringDegrees: maximumSteeringDegrees,
      description: attempt < reversals
        ? 'Avanzar e intentar completar el giro antes del siguiente retroceso.'
        : 'Completar la maniobra y volver al carril propio.'
    });
  }

  return {
    status: feasibility.status,
    classification: reversals > 1
      ? 'aptitud-condicionada-multi-movimiento'
      : 'requiere-verificacion-manual',
    stationMeters,
    reversals,
    steps,
    minimumClearanceMeters: feasibility.minimumClearanceMeters,
    requiresOpposingLane: reversals > 0,
    reasons: feasibility.reasons,
    feasibility
  };
}

export function planGeneralTrafficManeuver({
  curvature = 0,
  direction = 1,
  clearanceMeters = null,
  lateralOpeningMeters = 0,
  attemptedSigns = [],
  maximumAttempts = 20,
  attemptNumber = 1
}) {
  if (![curvature, direction, lateralOpeningMeters, maximumAttempts, attemptNumber].every(Number.isFinite) ||
    Math.abs(direction) !== 1 ||
    maximumAttempts < 1 ||
    attemptNumber < 1 ||
    lateralOpeningMeters < 0 ||
    (clearanceMeters !== null && !Number.isFinite(clearanceMeters)) ||
    !Array.isArray(attemptedSigns)) {
    throw new RangeError('Los datos para planificar una maniobra general deben ser válidos.');
  }

  const sides = [-1, 1];
  const blocked = Number.isFinite(clearanceMeters) && clearanceMeters < -0.02;
  const candidates = sides.map(sign => ({
    action: 'reverse-steer',
    sign,
    priority: (
      (attemptedSigns.includes(sign) ? 10 : 0) +
      (sign === Math.sign(curvature * direction) ? 1 : 0)
    ),
    feasible: blocked && attemptNumber <= maximumAttempts,
    reason: blocked ? 'retroceso con giro alternativo' : 'holgura insuficiente o no bloqueada'
  })).sort((left, right) => left.priority - right.priority);

  candidates.push({
    action: 'reverse',
    sign: 0,
    priority: lateralOpeningMeters >= 1 ? 2 : 20,
    feasible: blocked && lateralOpeningMeters >= 0.5,
    reason: 'retroceso recto cuando existe una apertura lateral mínima'
  });
  candidates.push({
    action: 'advance',
    sign: 0,
    priority: blocked ? 30 : 1,
    feasible: !blocked,
    reason: 'avance seguro si el bloqueo ya no existe'
  });
  candidates.push({
    action: 'wait',
    sign: 0,
    priority: 40,
    feasible: attemptNumber <= maximumAttempts,
    reason: 'esperar liberación de tráfico o intervención'
  });

  return {
    status: candidates.some(candidate => candidate.feasible) ? 'candidates' : 'manual',
    candidates,
    requiresManualIntervention: !candidates.some(candidate => candidate.feasible)
  };
}

export function evaluateVehicleTurnFeasibility(samples, parameters) {
  const {
    wheelbaseMeters,
    lengthMeters,
    widthMeters,
    maximumSteeringAngleRadians,
    maximumLateralAccelerationMps2
  } = parameters || {};
  if (!Array.isArray(samples) || samples.length === 0 ||
    ![
      wheelbaseMeters,
      lengthMeters,
      widthMeters,
      maximumSteeringAngleRadians
    ].every(Number.isFinite) ||
    wheelbaseMeters <= 0 ||
    lengthMeters <= 0 ||
    widthMeters <= 0 ||
    maximumSteeringAngleRadians <= 0 ||
    maximumSteeringAngleRadians >= Math.PI / 2 ||
    (maximumLateralAccelerationMps2 !== undefined &&
      (!Number.isFinite(maximumLateralAccelerationMps2) ||
        maximumLateralAccelerationMps2 <= 0))) {
    throw new RangeError('Las dimensiones y el ángulo máximo de dirección deben ser válidos.');
  }

  let maximumRequiredSteeringAngleRadians = 0;
  let maximumRequiredLateralAccelerationMps2 = 0;
  let steeringLimitStationMeters = null;
  let lateralAccelerationLimitStationMeters = null;
  let minimumClearanceMeters = Infinity;
  let envelopeLimitStationMeters = null;
  let hasMissingRoadBoundaries = false;
  const steeringLimitProgressIntervals = [];
  let currentSteeringLimitInterval = null;
  const maximumCurvature = Math.tan(maximumSteeringAngleRadians) / wheelbaseMeters;
  const trackSteeringLimitProgress = (sample, exceedsLimit) => {
    if (!Number.isFinite(sample.progress) || !exceedsLimit) {
      currentSteeringLimitInterval = null;
      return;
    }
    if (currentSteeringLimitInterval) {
      currentSteeringLimitInterval.endProgress = sample.progress;
      return;
    }
    currentSteeringLimitInterval = {
      startProgress: sample.progress,
      endProgress: sample.progress
    };
    steeringLimitProgressIntervals.push(currentSteeringLimitInterval);
  };

  samples.forEach(sample => {
    if (!sample ||
      ![
        sample.stationMeters,
        sample.curvature,
        sample.direction,
        sample.laneOffsetMeters
      ].every(Number.isFinite) ||
      sample.direction === 0) {
      throw new RangeError('Las muestras de trayectoria deben tener datos finitos y un sentido válido.');
    }
    if (sample.speedMps !== undefined &&
      (!Number.isFinite(sample.speedMps) || sample.speedMps < 0)) {
      throw new RangeError('La velocidad de las muestras debe ser finita y no negativa.');
    }
    if (sample.footprintSections !== undefined &&
      !Array.isArray(sample.footprintSections)) {
      throw new RangeError('Las muestras de huella deben ser arreglos.');
    }

    const requiredSteeringAngleRadians = Math.atan(
      wheelbaseMeters * Math.abs(sample.curvature)
    );
    if (requiredSteeringAngleRadians > maximumRequiredSteeringAngleRadians) {
      maximumRequiredSteeringAngleRadians = requiredSteeringAngleRadians;
    }
    const steeringLimitExceeded = requiredSteeringAngleRadians >
      maximumSteeringAngleRadians + 1e-6;
    if (steeringLimitExceeded && steeringLimitStationMeters === null) {
      steeringLimitStationMeters = sample.stationMeters;
    }
    trackSteeringLimitProgress(sample, steeringLimitExceeded);
    if (Number.isFinite(sample.speedMps) &&
      Number.isFinite(maximumLateralAccelerationMps2)) {
      const requiredLateralAccelerationMps2 =
        sample.speedMps ** 2 * Math.abs(sample.curvature);
      maximumRequiredLateralAccelerationMps2 = Math.max(
        maximumRequiredLateralAccelerationMps2,
        requiredLateralAccelerationMps2
      );
      if (requiredLateralAccelerationMps2 >
        maximumLateralAccelerationMps2 + 1e-6 &&
        lateralAccelerationLimitStationMeters === null) {
        lateralAccelerationLimitStationMeters = sample.stationMeters;
      }
    }

    if (sample.footprintSections?.length) {
      sample.footprintSections.forEach(section => {
        if (!section ||
          !Number.isFinite(section.lateralOffsetMeters) ||
          !Number.isFinite(section.roadMin) ||
          !Number.isFinite(section.roadMax) ||
          section.roadMax < section.roadMin) {
          hasMissingRoadBoundaries = true;
          return;
        }

        const clearanceMeters = Math.min(
          section.lateralOffsetMeters - section.roadMin,
          section.roadMax - section.lateralOffsetMeters
        );
        if (clearanceMeters < minimumClearanceMeters) {
          minimumClearanceMeters = clearanceMeters;
          envelopeLimitStationMeters = Number.isFinite(section.stationMeters)
            ? section.stationMeters
            : sample.stationMeters;
        }
      });
      return;
    }

    if (!Number.isFinite(sample.roadMin) ||
      !Number.isFinite(sample.roadMax) ||
      sample.roadMax < sample.roadMin) {
      hasMissingRoadBoundaries = true;
      return;
    }

    const footprint = sweptVehicleFootprintSamples(
      lengthMeters,
      widthMeters,
      sample.curvature,
      sample.direction,
      sample.laneOffsetMeters
    );
    footprint.forEach(point => {
      const clearanceMeters = Math.min(
        point.lateralOffsetMeters - sample.roadMin,
        sample.roadMax - point.lateralOffsetMeters
      );
      if (clearanceMeters < minimumClearanceMeters) {
        minimumClearanceMeters = clearanceMeters;
        envelopeLimitStationMeters = sample.stationMeters;
      }
    });
  });

  const steeringLimitExceeded = steeringLimitStationMeters !== null;
  const lateralAccelerationLimitExceeded =
    lateralAccelerationLimitStationMeters !== null;
  const sweptEnvelopeOutsidePavement = minimumClearanceMeters < 0;
  const reasons = [];
  if (steeringLimitExceeded) reasons.push('steering-limit');
  if (lateralAccelerationLimitExceeded) {
    reasons.push('lateral-acceleration-limit');
  }
  if (sweptEnvelopeOutsidePavement) reasons.push('swept-envelope-outside-pavement');
  if (hasMissingRoadBoundaries) reasons.push('missing-road-boundaries');

  return {
    status: steeringLimitExceeded || lateralAccelerationLimitExceeded ||
      sweptEnvelopeOutsidePavement
      ? 'fail'
      : hasMissingRoadBoundaries
        ? 'unverified'
        : 'pass',
    reasons,
    maximumCurvature,
    maximumRequiredSteeringAngleRadians,
    maximumRequiredLateralAccelerationMps2,
    steeringLimitStationMeters,
    lateralAccelerationLimitStationMeters,
    steeringLimitProgressIntervals,
    minimumClearanceMeters: Number.isFinite(minimumClearanceMeters)
      ? minimumClearanceMeters
      : null,
    envelopeLimitStationMeters
  };
}

export function evaluateNormativeRadiusCompliance(samples, profile) {
  const radiusRows = profile?.minimumRadii;
  if (!Array.isArray(samples) || samples.length === 0 ||
    !Array.isArray(radiusRows) || radiusRows.length === 0 ||
    radiusRows.some(row => !Array.isArray(row) ||
      row.length !== 2 ||
      !row.every(Number.isFinite) ||
      row[0] <= 0 ||
      row[1] <= 0)) {
    throw new RangeError('Se requiere una tabla normativa válida y muestras de trayectoria.');
  }

  let checkedCurveCount = 0;
  let minimumRadiusMarginMeters = Infinity;
  let limitingStationMeters = null;
  let actualRadiusAtLimitMeters = null;
  let requiredRadiusAtLimitMeters = null;
  let tableSpeedAtLimitKmh = null;
  let missingSpeedStationMeters = null;
  let speedOutOfRangeStationMeters = null;
  let hasRadiusViolation = false;

  samples.forEach(sample => {
    if (!sample ||
      !Number.isFinite(sample.stationMeters) ||
      !Number.isFinite(sample.curvature)) {
      throw new RangeError('Las muestras normativas deben tener progresiva y curvatura finitas.');
    }
    if (Math.abs(sample.curvature) <= 1e-6) return;

    const designSpeedKmh = sample.designSpeedKmh;
    if (!Number.isFinite(designSpeedKmh) || designSpeedKmh <= 0) {
      missingSpeedStationMeters ??= sample.stationMeters;
      return;
    }
    const radiusRow = radiusRows.find(([tableSpeedKmh]) =>
      tableSpeedKmh >= designSpeedKmh
    );
    if (!radiusRow) {
      speedOutOfRangeStationMeters ??= sample.stationMeters;
      return;
    }

    checkedCurveCount++;
    const actualRadiusMeters = 1 / Math.abs(sample.curvature);
    const requiredRadiusMeters = radiusRow[1];
    const radiusMarginMeters = actualRadiusMeters - requiredRadiusMeters;
    if (radiusMarginMeters < minimumRadiusMarginMeters) {
      minimumRadiusMarginMeters = radiusMarginMeters;
      limitingStationMeters = sample.stationMeters;
      actualRadiusAtLimitMeters = actualRadiusMeters;
      requiredRadiusAtLimitMeters = requiredRadiusMeters;
      tableSpeedAtLimitKmh = radiusRow[0];
    }
    if (radiusMarginMeters < 0) hasRadiusViolation = true;
  });

  const hasUnverifiedCurves = missingSpeedStationMeters !== null ||
    speedOutOfRangeStationMeters !== null;
  const reasons = [];
  if (hasRadiusViolation) reasons.push('minimum-radius-not-met');
  if (missingSpeedStationMeters !== null) reasons.push('design-speed-missing');
  if (speedOutOfRangeStationMeters !== null) reasons.push('design-speed-out-of-range');

  return {
    status: hasRadiusViolation
      ? 'fail'
      : hasUnverifiedCurves
        ? 'unverified'
        : checkedCurveCount === 0
          ? 'no-curves'
          : 'pass',
    reasons,
    checkedCurveCount,
    limitingStationMeters,
    actualRadiusAtLimitMeters,
    requiredRadiusAtLimitMeters,
    tableSpeedAtLimitKmh,
    minimumRadiusMarginMeters: Number.isFinite(minimumRadiusMarginMeters)
      ? minimumRadiusMarginMeters
      : null,
    missingSpeedStationMeters,
    speedOutOfRangeStationMeters
  };
}

export function hasCurvePassingPriority(ownVehicle, otherVehicle) {
  const own = ownVehicle || {};
  const other = otherVehicle || {};
  if (![own.direction, own.priorityOrder, other.direction, other.priorityOrder]
    .every(Number.isFinite) ||
    own.direction === 0 || other.direction === 0 ||
    typeof own.inCurve !== 'boolean' || typeof other.inCurve !== 'boolean') {
    throw new RangeError('Los datos de prioridad para el paso en curva deben ser válidos.');
  }
  if (own.inCurve !== other.inCurve) return own.inCurve;
  if (own.priorityOrder !== other.priorityOrder) {
    return own.priorityOrder < other.priorityOrder;
  }
  return own.direction > other.direction;
}

export function effectiveTrafficLaneOffsetMeters(
  laneOffsetMeters,
  curveOffsetMeters,
  dynamicsOffsetMeters
) {
  if (![laneOffsetMeters, curveOffsetMeters, dynamicsOffsetMeters]
    .every(Number.isFinite)) {
    throw new RangeError('Los desplazamientos laterales deben ser valores finitos.');
  }
  return laneOffsetMeters + curveOffsetMeters + dynamicsOffsetMeters;
}

export function wheelTrackDistanceFactor(curvature, direction, lateralOffsetMeters) {
  if (![curvature, direction, lateralOffsetMeters].every(Number.isFinite) ||
    direction === 0) {
    throw new RangeError('La curvatura, el sentido y la posición lateral deben ser finitos y válidos.');
  }
  return Math.max(0, 1 - curvature * direction * lateralOffsetMeters);
}

export function smoothTrafficAttitude(current, target, deltaSeconds, response) {
  if (![current, target, deltaSeconds, response].every(Number.isFinite) ||
    deltaSeconds < 0 || response < 0) {
    throw new RangeError('La orientación debe ser finita; el tiempo y la respuesta no negativos.');
  }
  const blend = 1 - Math.exp(-response * deltaSeconds);
  return current + (target - current) * blend;
}

export function createVehicleDynamicsState() {
  return {
    lateralOffsetMeters: 0,
    lateralVelocityMps: 0,
    headingErrorRadians: 0,
    yawRateRadiansPerSecond: 0,
    steeringAngleRadians: 0
  };
}

export function stepVehicleBicycleDynamics(
  state,
  speedMps,
  curvature,
  deltaSeconds,
  parameters
) {
  const {
    massKg,
    wheelbaseMeters,
    yawInertiaKgM2,
    frictionCoefficient = 0.8,
    steeringResponse = 8,
    maximumSteeringAngleRadians = Math.PI * 35 / 180
  } = parameters || {};
  if (![speedMps, curvature, deltaSeconds, massKg, wheelbaseMeters,
    yawInertiaKgM2, frictionCoefficient, steeringResponse,
    maximumSteeringAngleRadians].every(Number.isFinite) ||
    speedMps < 0 || deltaSeconds < 0 || massKg <= 0 ||
    wheelbaseMeters <= 0 || yawInertiaKgM2 <= 0 ||
    frictionCoefficient <= 0 || steeringResponse <= 0 ||
    maximumSteeringAngleRadians <= 0) {
    throw new RangeError('Los parámetros de dinámica vehicular deben ser finitos y válidos.');
  }
  if (!state || ![
    state.lateralOffsetMeters,
    state.lateralVelocityMps,
    state.headingErrorRadians,
    state.yawRateRadiansPerSecond,
    state.steeringAngleRadians
  ].every(Number.isFinite)) {
    throw new RangeError('El estado dinámico del vehículo debe ser finito y válido.');
  }
  if (deltaSeconds === 0) return { ...state };

  const axleDistanceFront = wheelbaseMeters * 0.45;
  const axleDistanceRear = wheelbaseMeters - axleDistanceFront;
  const frontNormalLoad = massKg * 9.81 * axleDistanceRear / wheelbaseMeters;
  const rearNormalLoad = massKg * 9.81 * axleDistanceFront / wheelbaseMeters;
  const frontCorneringStiffness = frontNormalLoad * 7;
  const rearCorneringStiffness = rearNormalLoad * 7;
  const substepCount = Math.max(1, Math.ceil(deltaSeconds / (1 / 120)));
  const step = deltaSeconds / substepCount;
  let lateralOffset = state.lateralOffsetMeters;
  let lateralVelocity = state.lateralVelocityMps;
  let headingError = state.headingErrorRadians;
  let yawRate = state.yawRateRadiansPerSecond;
  let steeringAngle = state.steeringAngleRadians;

  for (let index = 0; index < substepCount; index++) {
    const targetSteering = speedMps < 0.25
      ? 0
      : Math.atan(wheelbaseMeters * curvature) -
        0.8 * headingError -
        Math.atan2(0.35 * lateralOffset, Math.max(speedMps, 2));
    const boundedTargetSteering = Math.min(
      maximumSteeringAngleRadians,
      Math.max(-maximumSteeringAngleRadians, targetSteering)
    );
    steeringAngle += (boundedTargetSteering - steeringAngle) *
      (1 - Math.exp(-steeringResponse * step));

    if (speedMps < 0.25) {
      const decay = Math.exp(-4 * step);
      lateralVelocity *= decay;
      yawRate *= decay;
      headingError *= decay;
      lateralOffset += lateralVelocity * step;
      continue;
    }

    const longitudinalSpeed = Math.max(speedMps, 1);
    const frontSlipAngle = steeringAngle - Math.atan2(
      lateralVelocity + axleDistanceFront * yawRate,
      longitudinalSpeed
    );
    const rearSlipAngle = -Math.atan2(
      lateralVelocity - axleDistanceRear * yawRate,
      longitudinalSpeed
    );
    const frontLateralForce = Math.max(
      -frictionCoefficient * frontNormalLoad,
      Math.min(
        frictionCoefficient * frontNormalLoad,
        frontCorneringStiffness * frontSlipAngle
      )
    );
    const rearLateralForce = Math.max(
      -frictionCoefficient * rearNormalLoad,
      Math.min(
        frictionCoefficient * rearNormalLoad,
        rearCorneringStiffness * rearSlipAngle
      )
    );
    const lateralAcceleration =
      (frontLateralForce + rearLateralForce) / massKg -
      longitudinalSpeed * yawRate;
    const yawAcceleration =
      (axleDistanceFront * frontLateralForce -
        axleDistanceRear * rearLateralForce) / yawInertiaKgM2;

    lateralVelocity += lateralAcceleration * step;
    yawRate += yawAcceleration * step;
    headingError += (yawRate - speedMps * curvature) * step;
    lateralOffset += (
      lateralVelocity + speedMps * Math.sin(headingError)
    ) * step;
  }

  return {
    lateralOffsetMeters: lateralOffset,
    lateralVelocityMps: lateralVelocity,
    headingErrorRadians: headingError,
    yawRateRadiansPerSecond: yawRate,
    steeringAngleRadians: steeringAngle
  };
}

export function createSteeredVehicleState(x, z, headingRadians) {
  if (![x, z, headingRadians].every(Number.isFinite)) {
    throw new RangeError('La posición y el rumbo iniciales deben ser finitos.');
  }
  return {
    x,
    z,
    headingRadians,
    steeringAngleRadians: 0,
    headingErrorRadians: 0,
    lateralOffsetMeters: null,
    pavementClearanceMeters: null
  };
}

export function stepManualManeuverSteeredState(
  state,
  throttleInput,
  steeringInput,
  deltaSeconds,
  parameters
) {
  const wheelbaseMeters = Number.isFinite(parameters?.wheelbaseMeters) &&
    parameters.wheelbaseMeters > 0
    ? parameters.wheelbaseMeters
    : 6.46;
  const maximumSteeringAngleRadians = Number.isFinite(parameters?.maximumSteeringAngleRadians) &&
    parameters.maximumSteeringAngleRadians > 0 &&
    parameters.maximumSteeringAngleRadians < Math.PI / 2
    ? parameters.maximumSteeringAngleRadians
    : 26 * Math.PI / 180;
  const maximumSpeedMps = Number.isFinite(parameters?.maximumSpeedMps) &&
    parameters.maximumSpeedMps > 0
    ? parameters.maximumSpeedMps
    : 3;
  const steeringResponse = Number.isFinite(parameters?.steeringResponse) &&
    parameters.steeringResponse > 0
    ? parameters.steeringResponse
    : 8;
  const safeThrottle = Number.isFinite(throttleInput) ? throttleInput : 0;
  const safeSteering = Number.isFinite(steeringInput) ? steeringInput : 0;
  const safeDelta = Number.isFinite(deltaSeconds)
    ? Math.max(0, deltaSeconds)
    : 0;
  if (!state || ![
    state.x,
    state.z,
    state.headingRadians,
    state.steeringAngleRadians
  ].every(Number.isFinite)) {
    return state;
  }

  const throttle = Math.max(-1, Math.min(1, safeThrottle));
  const steering = Math.max(-1, Math.min(1, safeSteering));
  const targetSteering = steering * maximumSteeringAngleRadians;
  if (safeDelta === 0) return { ...state };
  const substepCount = Math.max(1, Math.ceil(safeDelta / (1 / 120)));
  const substep = safeDelta / substepCount;
  let next = { ...state };
  for (let index = 0; index < substepCount; index++) {
    next.steeringAngleRadians +=
      (targetSteering - next.steeringAngleRadians) *
      (1 - Math.exp(-steeringResponse * substep));
    const speedMps = throttle * maximumSpeedMps;
    if (speedMps === 0) continue;
    const halfStepHeading = next.headingRadians +
      speedMps * Math.tan(next.steeringAngleRadians) /
      wheelbaseMeters * substep / 2;
    next.x += speedMps * Math.sin(halfStepHeading) * substep;
    next.z += speedMps * Math.cos(halfStepHeading) * substep;
    next.headingRadians +=
      speedMps * Math.tan(next.steeringAngleRadians) /
      wheelbaseMeters * substep;
  }
  return next;
}

export function shiftSteeredVehicleStateLaterally(
  state,
  lateralOffsetDeltaMeters,
  tangentX,
  tangentZ,
  direction
) {
  if (!state || ![
    state.x,
    state.z,
    state.headingRadians,
    lateralOffsetDeltaMeters,
    tangentX,
    tangentZ,
    direction
  ].every(Number.isFinite) || direction === 0) {
    throw new RangeError('El estado, desplazamiento y sentido del vehículo deben ser válidos.');
  }
  const tangentLength = Math.hypot(tangentX, tangentZ);
  if (tangentLength <= 1e-8) {
    throw new RangeError('La tangente de la ruta debe tener una longitud válida.');
  }
  const signedOffsetDelta = Math.sign(direction) * lateralOffsetDeltaMeters;
  return {
    ...state,
    x: state.x - tangentZ / tangentLength * signedOffsetDelta,
    z: state.z + tangentX / tangentLength * signedOffsetDelta,
    lateralOffsetMeters: Number.isFinite(state.lateralOffsetMeters)
      ? state.lateralOffsetMeters + lateralOffsetDeltaMeters
      : null,
    pavementClearanceMeters: null
  };
}

export function vehicleCenterFromRearAxle(
  rearAxleX,
  rearAxleZ,
  headingRadians,
  rearAxleOffsetX,
  rearAxleOffsetZ
) {
  if (![rearAxleX, rearAxleZ, headingRadians, rearAxleOffsetX,
    rearAxleOffsetZ].every(Number.isFinite)) {
    throw new RangeError('La posición y el desplazamiento del eje trasero deben ser finitos.');
  }
  return {
    x: rearAxleX + Math.cos(headingRadians) * rearAxleOffsetX +
      Math.sin(headingRadians) * rearAxleOffsetZ,
    z: rearAxleZ - Math.sin(headingRadians) * rearAxleOffsetX +
      Math.cos(headingRadians) * rearAxleOffsetZ
  };
}

export function rearAxleProgressOnPath(
  centerProgress,
  pathLength,
  rearAxleOffsetMeters,
  direction
) {
  if (![centerProgress, pathLength, rearAxleOffsetMeters, direction]
    .every(Number.isFinite) || pathLength <= 0 || direction === 0) {
    throw new RangeError('La progresiva, longitud y desplazamiento del vehículo deben ser válidos.');
  }
  return Math.max(
    0,
    Math.min(
      1,
      centerProgress - direction * rearAxleOffsetMeters / pathLength
    )
  );
}

export function distanceToRouteProgressMeters(
  currentProgress,
  targetProgress,
  pathLength,
  direction,
  loopStart = null
) {
  if (![currentProgress, targetProgress, pathLength, direction]
    .every(Number.isFinite) || currentProgress < 0 || currentProgress > 1 ||
    targetProgress < 0 || targetProgress > 1 || pathLength <= 0 ||
    direction === 0 ||
    (loopStart !== null &&
      (!Number.isFinite(loopStart) || loopStart < 0 || loopStart > 1))) {
    throw new RangeError('Las progresivas, longitud y sentido de ruta deben ser válidos.');
  }
  if (loopStart !== null && targetProgress < loopStart) return null;
  let distanceInProgress = (targetProgress - currentProgress) * direction;
  if (distanceInProgress < 0) {
    if (loopStart === null) return null;
    const loopLength = 1 - loopStart;
    if (loopLength <= 1e-6) return null;
    distanceInProgress += loopLength;
  }
  return distanceInProgress * pathLength;
}

export function isProgressProjectionWithinDistance(
  currentProgress,
  projectedProgress,
  pathLength,
  direction,
  maximumDistance,
  loopStart = null
) {
  if (!Number.isFinite(maximumDistance) || maximumDistance < 0) {
    throw new RangeError('La distancia máxima de proyección debe ser válida.');
  }
  const distance = distanceToRouteProgressMeters(
    currentProgress,
    projectedProgress,
    pathLength,
    direction,
    loopStart
  );
  return Number.isFinite(distance) && distance <= maximumDistance;
}

export function advanceTrafficProgress(
  progress,
  distanceMeters,
  pathLength,
  direction,
  loopStart = null
) {
  if (![progress, distanceMeters, pathLength, direction]
    .every(Number.isFinite) || progress < 0 || progress > 1 ||
    pathLength <= 0 || Math.abs(direction) !== 1 ||
    (loopStart !== null &&
      (!Number.isFinite(loopStart) || loopStart < 0 || loopStart > 1))) {
    throw new RangeError('Los datos para avanzar la progresiva deben ser válidos.');
  }
  const nextProgress = progress + direction * distanceMeters / pathLength;
  if (loopStart === null) return Math.max(0, Math.min(1, nextProgress));
  if (distanceMeters < 0) {
    return Math.max(0, Math.min(1, nextProgress));
  }
  const loopLength = 1 - loopStart;
  if (loopLength <= 1e-6) return Math.max(0, Math.min(1, nextProgress));
  const loopOffset = ((nextProgress - loopStart) % loopLength + loopLength) % loopLength;
  return loopStart + loopOffset;
}

export function trafficShouldRestartAtRouteEnd(
  currentProgress,
  initialProgress,
  pathLength,
  direction,
  vehicleLengthMeters,
  safetyStopped,
  loop = false
) {
  if (![currentProgress, initialProgress, pathLength, direction,
    vehicleLengthMeters].every(Number.isFinite) ||
    currentProgress < 0 || currentProgress > 1 ||
    initialProgress < 0 || initialProgress > 1 || pathLength <= 0 ||
    Math.abs(direction) !== 1 || vehicleLengthMeters <= 0 ||
    typeof safetyStopped !== 'boolean' || typeof loop !== 'boolean') {
    throw new RangeError('Los datos para detectar el final de ruta deben ser válidos.');
  }
  if (loop) return false;

  const travelledMeters = (currentProgress - initialProgress) *
    direction * pathLength;
  if (travelledMeters < Math.min(1, pathLength * 0.01)) return false;

  const remainingMeters = Math.max(
    0,
    (direction > 0 ? 1 - currentProgress : currentProgress) * pathLength
  );
  return remainingMeters <= 1e-5 ||
    (safetyStopped && remainingMeters <= vehicleLengthMeters * 0.6);
}

export function projectPointToPathDistance(
  path,
  cumulativeDistances,
  x,
  z,
  approximateDistance,
  searchRadius,
  allowGlobalFallback = true
) {
  if (!Array.isArray(path) || path.length < 2 ||
    !Array.isArray(cumulativeDistances) ||
    cumulativeDistances.length !== path.length ||
    ![x, z, approximateDistance, searchRadius].every(Number.isFinite) ||
    searchRadius < 0) {
    throw new RangeError('La ruta y la proyección deben contener valores finitos y válidos.');
  }
  const totalDistance = cumulativeDistances[cumulativeDistances.length - 1];
  if (!Number.isFinite(totalDistance) || totalDistance <= 0) {
    throw new RangeError('La longitud acumulada de la ruta debe ser positiva.');
  }

  const minimumDistance = Math.max(0, approximateDistance - searchRadius);
  const maximumDistance = Math.min(totalDistance, approximateDistance + searchRadius);
  let bestDistanceSquared = Infinity;
  let bestPathDistance = null;
  let bestApproximationDelta = Infinity;

  const searchRanges = [[minimumDistance, maximumDistance]];
  if (allowGlobalFallback) {
    searchRanges.push([0, totalDistance]);
  }
  for (const [rangeMinimumDistance, rangeMaximumDistance] of searchRanges) {
    let low = 1;
    let high = path.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (cumulativeDistances[middle] < rangeMinimumDistance) low = middle + 1;
      else high = middle;
    }

    for (let index = low; index < path.length &&
      cumulativeDistances[index - 1] <= rangeMaximumDistance; index++) {
      const segmentStartDistance = cumulativeDistances[index - 1];
      const segmentEndDistance = cumulativeDistances[index];
      const segmentLength = segmentEndDistance - segmentStartDistance;
      if (!Number.isFinite(segmentStartDistance) ||
        !Number.isFinite(segmentEndDistance) ||
        segmentLength <= 0 ||
        segmentEndDistance < rangeMinimumDistance ||
        segmentStartDistance > rangeMaximumDistance) {
        continue;
      }

      const start = path[index - 1];
      const end = path[index];
      if (![start?.x, start?.z, end?.x, end?.z].every(Number.isFinite)) {
        throw new RangeError('Los puntos de la ruta deben tener coordenadas finitas.');
      }
      const deltaX = end.x - start.x;
      const deltaZ = end.z - start.z;
      const segmentLengthSquared = deltaX ** 2 + deltaZ ** 2;
      if (segmentLengthSquared <= 1e-12) continue;

      const minimumT = Math.max(
        0,
        (rangeMinimumDistance - segmentStartDistance) / segmentLength
      );
      const maximumT = Math.min(
        1,
        (rangeMaximumDistance - segmentStartDistance) / segmentLength
      );
      if (minimumT > maximumT) continue;

      const projectedT = (
        (x - start.x) * deltaX + (z - start.z) * deltaZ
      ) / segmentLengthSquared;
      const segmentT = Math.max(minimumT, Math.min(maximumT, projectedT));
      const offsetX = x - (start.x + deltaX * segmentT);
      const offsetZ = z - (start.z + deltaZ * segmentT);
      const distanceSquared = offsetX ** 2 + offsetZ ** 2;
      const pathDistance = segmentStartDistance + segmentLength * segmentT;
      const approximationDelta = Math.abs(pathDistance - approximateDistance);
      if (distanceSquared < bestDistanceSquared - 1e-9 ||
        (Math.abs(distanceSquared - bestDistanceSquared) <= 1e-9 &&
          approximationDelta < bestApproximationDelta)) {
        bestDistanceSquared = distanceSquared;
        bestPathDistance = pathDistance;
        bestApproximationDelta = approximationDelta;
      }
    }
    if (Number.isFinite(bestPathDistance)) break;
  }

  if (!Number.isFinite(bestPathDistance)) {
    if (!allowGlobalFallback) return null;
    throw new RangeError('No se encontró un segmento válido dentro del rango de proyección.');
  }
  return bestPathDistance;
}

export function stepSteeredVehicleTrajectory(
  state,
  targetX,
  targetZ,
  speedMps,
  deltaSeconds,
  parameters
) {
  const {
    wheelbaseMeters,
    maximumSteeringAngleRadians,
    steeringResponse = 8,
    steeringSign = null,
    minimumSteeringAngleRadians = 0
  } = parameters || {};
  if (![targetX, targetZ, speedMps, deltaSeconds, wheelbaseMeters,
    maximumSteeringAngleRadians, steeringResponse,
    minimumSteeringAngleRadians].every(Number.isFinite) ||
    deltaSeconds < 0 || wheelbaseMeters <= 0 ||
    maximumSteeringAngleRadians <= 0 ||
    maximumSteeringAngleRadians >= Math.PI / 2 || steeringResponse <= 0 ||
    minimumSteeringAngleRadians < 0 ||
    minimumSteeringAngleRadians > maximumSteeringAngleRadians ||
    (steeringSign !== null &&
      (!Number.isFinite(steeringSign) || Math.abs(steeringSign) !== 1))) {
    throw new RangeError('Los parámetros de trayectoria y dirección deben ser finitos y válidos.');
  }
  if (!state || ![
    state.x,
    state.z,
    state.headingRadians,
    state.steeringAngleRadians
  ].every(Number.isFinite)) {
    throw new RangeError('El estado de trayectoria del vehículo debe ser finito y válido.');
  }
  if (deltaSeconds === 0) return { ...state };

  const substepCount = Math.max(1, Math.ceil(deltaSeconds / (1 / 120)));
  const step = deltaSeconds / substepCount;
  let x = state.x;
  let z = state.z;
  let heading = state.headingRadians;
  let steeringAngle = state.steeringAngleRadians;

  for (let index = 0; index < substepCount; index++) {
    const targetDeltaX = targetX - x;
    const targetDeltaZ = targetZ - z;
    const targetDistanceSquared = targetDeltaX ** 2 + targetDeltaZ ** 2;
    const targetRightOffset = targetDeltaX * Math.cos(heading) -
      targetDeltaZ * Math.sin(heading);
    const forwardTargetRightOffset = speedMps > 0 &&
      Math.abs(targetRightOffset) < 0.12
      ? 0
      : targetRightOffset;
    const targetCurvature = targetDistanceSquared > 0.04
      ? 2 * forwardTargetRightOffset / targetDistanceSquared
      : 0;
    const purePursuitSteering = Math.atan(wheelbaseMeters * targetCurvature);
    const targetSteering = steeringSign === null
      ? purePursuitSteering
      : steeringSign * Math.max(
        Math.abs(purePursuitSteering),
        minimumSteeringAngleRadians
      );
    const boundedTargetSteering = Math.max(
      -maximumSteeringAngleRadians,
      Math.min(maximumSteeringAngleRadians, targetSteering)
    );
    steeringAngle += (boundedTargetSteering - steeringAngle) *
      (1 - Math.exp(-steeringResponse * step));

    if (speedMps === 0) continue;

    const halfStepHeading = heading +
      speedMps * Math.tan(steeringAngle) / wheelbaseMeters * step / 2;
    x += speedMps * Math.sin(halfStepHeading) * step;
    z += speedMps * Math.cos(halfStepHeading) * step;
    heading += speedMps * Math.tan(steeringAngle) /
      wheelbaseMeters * step;
  }

  return {
    ...state,
    x,
    z,
    headingRadians: heading,
    steeringAngleRadians: steeringAngle
  };
}

export function stepRigidVehicleTrajectory(
  state,
  targetX,
  targetZ,
  speedMps,
  deltaSeconds,
  parameters
) {
  const {
    wheelbaseMeters,
    maximumSteeringAngleRadians,
    steeringResponse = 8,
    maximumSteeringRateRadiansPerSecond,
    steeringSign = null,
    minimumSteeringAngleRadians = 0,
    lateralVelocityPreviewGain = 0,
    massKg,
    yawInertiaKgM2,
    rearAxleToCenterMeters,
    frictionCoefficient = 0.8,
    wheels = []
  } = parameters || {};
  if (![targetX, targetZ, speedMps, deltaSeconds, wheelbaseMeters,
    maximumSteeringAngleRadians, steeringResponse,
    minimumSteeringAngleRadians, massKg, yawInertiaKgM2,
    lateralVelocityPreviewGain, frictionCoefficient].every(Number.isFinite) ||
    (rearAxleToCenterMeters !== undefined &&
      (!Number.isFinite(rearAxleToCenterMeters) ||
        rearAxleToCenterMeters < 0)) ||
    (maximumSteeringRateRadiansPerSecond !== undefined &&
      (!Number.isFinite(maximumSteeringRateRadiansPerSecond) ||
        maximumSteeringRateRadiansPerSecond <= 0)) ||
    !Array.isArray(wheels) || deltaSeconds < 0 || wheelbaseMeters <= 0 ||
    maximumSteeringAngleRadians <= 0 ||
    maximumSteeringAngleRadians >= Math.PI / 2 || steeringResponse <= 0 ||
    minimumSteeringAngleRadians < 0 ||
    minimumSteeringAngleRadians > maximumSteeringAngleRadians ||
    lateralVelocityPreviewGain < 0 || lateralVelocityPreviewGain > 2 ||
    massKg <= 0 || yawInertiaKgM2 <= 0 || frictionCoefficient <= 0 ||
    (steeringSign !== null &&
      (!Number.isFinite(steeringSign) || Math.abs(steeringSign) !== 1)) ||
    wheels.some(wheel => !wheel ||
      ![wheel.lateralMeters, wheel.longitudinalMeters,
        wheel.localOffsetXMeters].every(Number.isFinite) ||
      typeof wheel.steerable !== 'boolean')) {
    throw new RangeError('Los parámetros del vehículo rígido deben ser finitos y válidos.');
  }
  if (!state || ![
    state.x,
    state.z,
    state.headingRadians,
    state.steeringAngleRadians
  ].every(Number.isFinite)) {
    throw new RangeError('El estado de trayectoria del vehículo debe ser finito y válido.');
  }
  if ((state.lateralVelocityMps !== undefined &&
      !Number.isFinite(state.lateralVelocityMps)) ||
    (state.yawRateRadiansPerSecond !== undefined &&
      !Number.isFinite(state.yawRateRadiansPerSecond))) {
    throw new RangeError('Las velocidades del vehículo rígido deben ser finitas.');
  }
  if (deltaSeconds === 0) return { ...state };

  const wheelLoad = wheels.length > 0
    ? massKg * 9.81 / wheels.length
    : 0;
  const wheelCorneringStiffness = wheelLoad * 7;
  const centerToRearAxle = Number.isFinite(rearAxleToCenterMeters)
    ? rearAxleToCenterMeters
    : wheelbaseMeters * 0.45;
  const yawInertiaAtRearAxle = yawInertiaKgM2 +
    massKg * centerToRearAxle ** 2;
  const substepCount = Math.max(1, Math.ceil(deltaSeconds / (1 / 120)));
  const step = deltaSeconds / substepCount;
  let x = state.x;
  let z = state.z;
  let heading = state.headingRadians;
  let steeringAngle = state.steeringAngleRadians;
  let lateralVelocity = state.lateralVelocityMps === undefined
    ? 0
    : state.lateralVelocityMps;
  let yawRate = state.yawRateRadiansPerSecond === undefined
    ? 0
    : state.yawRateRadiansPerSecond;

  for (let index = 0; index < substepCount; index++) {
    const targetDeltaX = targetX - x;
    const targetDeltaZ = targetZ - z;
    const targetDistanceSquared = targetDeltaX ** 2 + targetDeltaZ ** 2;
    const targetRightOffset = targetDeltaX * Math.cos(heading) -
      targetDeltaZ * Math.sin(heading);
    const previewTimeSeconds = Math.abs(speedMps) > 0.25
      ? Math.sqrt(targetDistanceSquared) / Math.abs(speedMps)
      : 0;
    const dampedTargetRightOffset = targetRightOffset -
      lateralVelocityPreviewGain *
        lateralVelocity * previewTimeSeconds;
    const forwardTargetRightOffset = speedMps > 0 &&
      Math.abs(dampedTargetRightOffset) < 0.18
      ? 0
      : dampedTargetRightOffset;
    const targetCurvature = targetDistanceSquared > 0.04
      ? 2 * forwardTargetRightOffset / targetDistanceSquared
      : 0;
    const purePursuitSteering = Math.atan(wheelbaseMeters * targetCurvature);
    const targetSteering = steeringSign === null
      ? purePursuitSteering
      : steeringSign * Math.max(
        Math.abs(purePursuitSteering),
        minimumSteeringAngleRadians
      );
    const boundedTargetSteering = Math.max(
      -maximumSteeringAngleRadians,
      Math.min(maximumSteeringAngleRadians, targetSteering)
    );
    const steeringDelta = (boundedTargetSteering - steeringAngle) *
      (1 - Math.exp(-steeringResponse * step));
    const maximumSteeringStep =
      maximumSteeringRateRadiansPerSecond === undefined
        ? Infinity
        : maximumSteeringRateRadiansPerSecond * step;
    steeringAngle += Math.max(
      -maximumSteeringStep,
      Math.min(maximumSteeringStep, steeringDelta)
    );

    if (Math.abs(speedMps) < 0.25 || !wheels.length) {
      const decay = Math.exp(-4 * step);
      lateralVelocity *= decay;
      yawRate *= decay;
    } else {
      let totalLateralForce = 0;
      let totalYawMoment = 0;
      wheels.forEach(wheel => {
        const wheelSteeringAngle = wheel.steerable
          ? ackermannWheelSteeringAngle(
            steeringAngle,
            wheelbaseMeters,
            wheel.localOffsetXMeters
          )
          : 0;
        const wheelLongitudinalVelocity = speedMps -
          yawRate * wheel.lateralMeters;
        const wheelLateralVelocity = lateralVelocity +
          yawRate * wheel.longitudinalMeters;
        const tireLateralVelocity =
          wheelLateralVelocity * Math.cos(wheelSteeringAngle) -
          wheelLongitudinalVelocity * Math.sin(wheelSteeringAngle);
        const slipAngle = Math.atan2(
          tireLateralVelocity,
          Math.max(Math.abs(wheelLongitudinalVelocity), 0.25)
        );
        const tireLateralForce = Math.max(
          -frictionCoefficient * wheelLoad,
          Math.min(
            frictionCoefficient * wheelLoad,
            -wheelCorneringStiffness * slipAngle
          )
        );
        const lateralForce = tireLateralForce * Math.cos(wheelSteeringAngle);
        const longitudinalForce = -tireLateralForce *
          Math.sin(wheelSteeringAngle);
        totalLateralForce += lateralForce;
        totalYawMoment += wheel.longitudinalMeters * lateralForce -
          wheel.lateralMeters * longitudinalForce;
      });

      lateralVelocity += (
        totalLateralForce / massKg - speedMps * yawRate
      ) * step;
      yawRate += totalYawMoment / yawInertiaAtRearAxle * step;
    }

    const halfStepHeading = heading + yawRate * step / 2;
    x += (
      speedMps * Math.sin(halfStepHeading) +
      lateralVelocity * Math.cos(halfStepHeading)
    ) * step;
    z += (
      speedMps * Math.cos(halfStepHeading) -
      lateralVelocity * Math.sin(halfStepHeading)
    ) * step;
    heading += yawRate * step;
  }

  return {
    ...state,
    x,
    z,
    headingRadians: heading,
    steeringAngleRadians: steeringAngle,
    lateralVelocityMps: lateralVelocity,
    yawRateRadiansPerSecond: yawRate
  };
}

export function counterSteeringSign(currentSteeringAngleRadians, attemptNumber) {
  if (!Number.isFinite(currentSteeringAngleRadians) ||
    !Number.isInteger(attemptNumber) || attemptNumber < 1) {
    throw new RangeError('El ángulo y el número de intento deben ser válidos.');
  }
  if (Math.abs(currentSteeringAngleRadians) > 1e-3) {
    return -Math.sign(currentSteeringAngleRadians);
  }
  return attemptNumber % 2 === 1 ? 1 : -1;
}

export function automaticManeuverReverseSteeringSign(curvature, direction) {
  if (![curvature, direction].every(Number.isFinite) ||
    Math.abs(direction) !== 1) {
    throw new RangeError('La curvatura y el sentido de la maniobra deben ser válidos.');
  }
  return Math.abs(curvature) > 0.001
    ? Math.sign(curvature * direction)
    : null;
}

export function automaticManeuverNextReverseSteeringSign(
  curvature,
  direction,
  currentSteeringAngleRadians,
  attemptNumber,
  previousSteeringSign = null
) {
  if (![curvature, direction, currentSteeringAngleRadians].every(Number.isFinite) ||
    Math.abs(direction) !== 1 ||
    !Number.isInteger(attemptNumber) || attemptNumber < 1 ||
    (previousSteeringSign !== null &&
      (!Number.isFinite(previousSteeringSign) ||
        Math.abs(previousSteeringSign) !== 1))) {
    throw new RangeError('Los parámetros de dirección para el intento deben ser válidos.');
  }
  if (attemptNumber > 1 && previousSteeringSign !== null) {
    return -previousSteeringSign;
  }
  return automaticManeuverReverseSteeringSign(curvature, direction) ??
    counterSteeringSign(currentSteeringAngleRadians, attemptNumber);
}

export function trafficTravelSignAfterDirectionChange(
  currentTravelSign,
  requestedTravelSign,
  travelSpeedMps
) {
  if (![currentTravelSign, requestedTravelSign, travelSpeedMps].every(Number.isFinite) ||
    Math.abs(currentTravelSign) !== 1 ||
    Math.abs(requestedTravelSign) !== 1 ||
    travelSpeedMps < 0) {
    throw new RangeError('El sentido y la velocidad del cambio de marcha deben ser válidos.');
  }
  return currentTravelSign !== requestedTravelSign && travelSpeedMps <= 0.05
    ? requestedTravelSign
    : currentTravelSign;
}

export function trafficSpeedTargetForDirectionChange(
  targetSpeedMps,
  currentTravelSign,
  requestedTravelSign
) {
  if (![targetSpeedMps, currentTravelSign, requestedTravelSign].every(Number.isFinite) ||
    targetSpeedMps < 0 ||
    Math.abs(currentTravelSign) !== 1 ||
    Math.abs(requestedTravelSign) !== 1) {
    throw new RangeError('La velocidad y el sentido del cambio de marcha deben ser válidos.');
  }
  return currentTravelSign === requestedTravelSign ? targetSpeedMps : 0;
}

export function automaticManeuverAllowsClearanceRecovery(
  currentClearanceMeters,
  nextClearanceMeters
) {
  if (![currentClearanceMeters, nextClearanceMeters].every(Number.isFinite)) {
    throw new RangeError('Las holguras de recuperación deben ser finitas.');
  }
  const doesNotWorsenMaterially =
    nextClearanceMeters >= currentClearanceMeters - 0.005;
  if (!doesNotWorsenMaterially) return false;
  return currentClearanceMeters >= -0.025 ||
    nextClearanceMeters > currentClearanceMeters + 1e-4;
}

export function automaticManeuverReverseTransition(
  reverseBlocked,
  attempts,
  maximumAttempts = 20
) {
  if (typeof reverseBlocked !== 'boolean' ||
    !Number.isInteger(attempts) || attempts < 0 ||
    !Number.isInteger(maximumAttempts) || maximumAttempts < 1) {
    throw new RangeError('El estado y el número de intentos de reversa deben ser válidos.');
  }
  if (!reverseBlocked) return 'advance';
  return attempts < maximumAttempts ? 'retry' : 'limit';
}

export function automaticManeuverReverseClearanceBlocked(clearanceMeters) {
  if (clearanceMeters !== null && !Number.isFinite(clearanceMeters)) {
    throw new RangeError('La holgura de las ruedas debe ser finita o nula.');
  }
  return Number.isFinite(clearanceMeters) && clearanceMeters < -0.02;
}

export function automaticManeuverAttemptHasAdvantage(
  initialClearanceMeters,
  finalClearanceMeters,
  initialDistanceToCriticalMeters,
  finalDistanceToCriticalMeters,
  minimumClearanceGainMeters = 0.05,
  minimumCriticalDistanceGainMeters = 0.25
) {
  if (![initialClearanceMeters, finalClearanceMeters,
    initialDistanceToCriticalMeters, finalDistanceToCriticalMeters,
    minimumClearanceGainMeters, minimumCriticalDistanceGainMeters]
    .every(Number.isFinite) ||
    minimumClearanceGainMeters < 0 ||
    minimumCriticalDistanceGainMeters < 0) {
    throw new RangeError('Las métricas de ventaja de la maniobra deben ser finitas.');
  }
  const clearanceGain = finalClearanceMeters - initialClearanceMeters;
  const criticalDistanceGain =
    finalDistanceToCriticalMeters - initialDistanceToCriticalMeters;
  return clearanceGain >= minimumClearanceGainMeters ||
    criticalDistanceGain >= minimumCriticalDistanceGainMeters;
}

export function automaticManeuverStallTransition(
  stalledSeconds,
  attempts,
  stallThresholdSeconds = 2.5,
  maximumAttempts = 20
) {
  if (![stalledSeconds, stallThresholdSeconds].every(Number.isFinite) ||
    stalledSeconds < 0 || stallThresholdSeconds <= 0 ||
    !Number.isInteger(attempts) || attempts < 0 ||
    !Number.isInteger(maximumAttempts) || maximumAttempts < 1) {
    throw new RangeError('El tiempo detenido y el número de intentos deben ser válidos.');
  }
  if (stalledSeconds < stallThresholdSeconds) return 'wait';
  return attempts < maximumAttempts ? 'retry' : 'limit';
}

export function automaticManeuverReverseSpeedLimit(clearanceMeters) {
  if (clearanceMeters !== null && !Number.isFinite(clearanceMeters)) {
    throw new RangeError('La holgura del pavimento debe ser válida.');
  }
  return Number.isFinite(clearanceMeters) && clearanceMeters < 0.25
    ? 0.4
    : 1.5;
}

export function automaticManeuverAdvanceSpeedLimit(targetSpeedMps) {
  if (!Number.isFinite(targetSpeedMps) || targetSpeedMps < 0) {
    throw new RangeError('La velocidad de avance de la maniobra debe ser finita y no negativa.');
  }
  return Math.min(targetSpeedMps, 1.5);
}

export function automaticManeuverIsAtCurve(curvature) {
  if (!Number.isFinite(curvature)) {
    throw new RangeError('La curvatura de la maniobra debe ser finita.');
  }
  return Math.abs(curvature) > 0.001;
}

export function automaticManeuverMaximumAttempts(
  vehicleLengthMeters,
  initialReverseDistanceMeters
) {
  if (![vehicleLengthMeters, initialReverseDistanceMeters]
    .every(Number.isFinite) ||
    vehicleLengthMeters <= 0 || initialReverseDistanceMeters <= 0) {
    throw new RangeError('La longitud y la distancia inicial de reversa deben ser válidas.');
  }
  const maximumReverseDistance = Math.max(
    initialReverseDistanceMeters,
    vehicleLengthMeters * 0.75
  );
  const reverseStep = automaticManeuverReverseStepMeters(vehicleLengthMeters);
  return Math.max(
    5,
    Math.ceil(
      (maximumReverseDistance - initialReverseDistanceMeters) / reverseStep
    ) + 1
  );
}

export function automaticManeuverReverseDistanceToClearCriticalPointMeters(
  distancePastCriticalPointMeters,
  wheelContactMarginMeters = 0.15
) {
  if (![distancePastCriticalPointMeters, wheelContactMarginMeters]
    .every(Number.isFinite) ||
    distancePastCriticalPointMeters < 0 || wheelContactMarginMeters < 0) {
    throw new RangeError('El sobrepaso crítico y el margen de rueda deben ser válidos.');
  }
  return distancePastCriticalPointMeters + wheelContactMarginMeters;
}

export function automaticManeuverReverseDistanceForLateralOpeningMeters(
  lateralOpeningMeters,
  wheelbaseMeters,
  maximumSteeringAngleRadians
) {
  if (![lateralOpeningMeters, wheelbaseMeters,
    maximumSteeringAngleRadians].every(Number.isFinite) ||
    lateralOpeningMeters < 0 || wheelbaseMeters <= 0 ||
    maximumSteeringAngleRadians <= 0 ||
    maximumSteeringAngleRadians >= Math.PI / 2) {
    throw new RangeError('La apertura lateral y la geometría de dirección deben ser válidas.');
  }
  if (lateralOpeningMeters === 0) return 0;
  const radiusMeters = wheelbaseMeters /
    Math.tan(maximumSteeringAngleRadians);
  const reachableOpeningMeters = Math.min(
    lateralOpeningMeters,
    radiusMeters * 2
  );
  return radiusMeters * Math.acos(
    Math.max(-1, Math.min(1, 1 - reachableOpeningMeters / radiusMeters))
  );
}

function automaticManeuverReverseStepMeters(vehicleLengthMeters) {
  return Math.min(1.25, Math.max(0.5, vehicleLengthMeters * 0.1));
}

export function automaticManeuverClearDistanceMeters(
  distanceToCriticalMeters,
  vehicleLengthMeters
) {
  if ((distanceToCriticalMeters !== null &&
      (!Number.isFinite(distanceToCriticalMeters) ||
        distanceToCriticalMeters < 0)) ||
    !Number.isFinite(vehicleLengthMeters) || vehicleLengthMeters <= 0) {
    throw new RangeError('La distancia crítica y la longitud del vehículo deben ser válidas.');
  }
  const clearanceMeters = Math.max(3, vehicleLengthMeters * 0.75);
  return clearanceMeters +
    (distanceToCriticalMeters === null ? 0 : distanceToCriticalMeters);
}

export function trafficManeuverLaneOffsetMeters(
  baseOffsetMeters,
  maneuverOffsetMeters,
  minimumOffsetMeters,
  maximumOffsetMeters
) {
  if (![baseOffsetMeters, maneuverOffsetMeters, minimumOffsetMeters,
    maximumOffsetMeters].every(Number.isFinite) ||
    minimumOffsetMeters > maximumOffsetMeters) {
    throw new RangeError('Los desplazamientos y límites laterales deben ser válidos.');
  }
  return Math.max(
    minimumOffsetMeters,
    Math.min(maximumOffsetMeters, baseOffsetMeters + maneuverOffsetMeters)
  );
}

export function trafficCurvePhaseLaneOffsetMeters(
  curvePhase,
  openingOffsetMeters
) {
  if (![curvePhase, openingOffsetMeters].every(Number.isFinite)) {
    throw new RangeError('La fase y la apertura lateral deben ser finitas.');
  }
  if (openingOffsetMeters === 0) return 0;
  if (curvePhase < 0) {
    const approachPhase = Math.max(-1, Math.min(0, curvePhase));
    return openingOffsetMeters * (1 + approachPhase);
  }
  if (curvePhase <= 0.25) {
    return openingOffsetMeters * (0.55 + 0.45 * curvePhase / 0.25);
  }
  if (curvePhase <= 0.55) {
    const phase = (curvePhase - 0.25) / 0.30;
    return openingOffsetMeters * (1 + (-0.35 - 1) * phase);
  }
  if (curvePhase <= 1) {
    const phase = (curvePhase - 0.55) / 0.45;
    return openingOffsetMeters * (-0.35 + (0.35 + 0.35) * phase);
  }
  return openingOffsetMeters * 0.35;
}

export function chooseReverseSteeringSign(
  preferredSign,
  movementDirection,
  normalSign,
  currentOffset,
  pavementMin,
  pavementMax,
  safeHalfWidth,
  honorPreferredWhenAvailable = false,
  avoidSign = null
) {
  if (![preferredSign, movementDirection, normalSign, currentOffset,
    pavementMin, pavementMax, safeHalfWidth].every(Number.isFinite) ||
    Math.abs(preferredSign) !== 1 || Math.abs(movementDirection) !== 1 ||
    Math.abs(normalSign) !== 1 || pavementMax < pavementMin ||
    safeHalfWidth < 0 || typeof honorPreferredWhenAvailable !== 'boolean' ||
    (avoidSign !== null &&
      (!Number.isFinite(avoidSign) || Math.abs(avoidSign) !== 1))) {
    throw new RangeError('Los parámetros de espacio para la reversa no son válidos.');
  }
  const minimumCenter = pavementMin + safeHalfWidth;
  const maximumCenter = pavementMax - safeHalfWidth;
  if (minimumCenter > maximumCenter) return preferredSign;
  const centerOffset = Math.max(
    minimumCenter,
    Math.min(maximumCenter, currentOffset)
  );
  const availableSpace = steeringSign => {
    const offsetDirection = -movementDirection * normalSign * steeringSign;
    return offsetDirection > 0
      ? maximumCenter - centerOffset
      : centerOffset - minimumCenter;
  };
  const preferredSpace = availableSpace(preferredSign);
  const alternateSign = -preferredSign;
  const alternateSpace = availableSpace(alternateSign);
  if (honorPreferredWhenAvailable && preferredSpace >= 0.5 &&
    preferredSpace >= alternateSpace * 0.75) {
    return avoidSign === preferredSign && alternateSpace >= 0.5
      ? alternateSign
      : preferredSign;
  }
  const chosenSign = alternateSpace > preferredSpace
    ? alternateSign
    : preferredSign;
  if (avoidSign === chosenSign && alternateSign !== avoidSign &&
    alternateSpace >= 0.5) {
    return alternateSign;
  }
  return chosenSign;
}

export function ackermannWheelSteeringAngle(
  centerSteeringAngleRadians,
  wheelbaseMeters,
  wheelLocalOffsetXMeters
) {
  if (![centerSteeringAngleRadians, wheelbaseMeters, wheelLocalOffsetXMeters]
    .every(Number.isFinite) || wheelbaseMeters <= 0 ||
    Math.abs(centerSteeringAngleRadians) >= Math.PI / 2) {
    throw new RangeError('Los parámetros Ackermann deben ser finitos y válidos.');
  }
  const steeringTangent = Math.tan(centerSteeringAngleRadians);
  const denominator = wheelbaseMeters +
    wheelLocalOffsetXMeters * steeringTangent;
  if (Math.abs(denominator) < 1e-6) {
    return Math.sign(steeringTangent) * (Math.PI / 2 - 1e-4);
  }
  return Math.atan2(wheelbaseMeters * steeringTangent, denominator);
}

export function vehiclePavementClearanceMeters(
  lateralOffsetMeters,
  headingErrorRadians,
  lengthMeters,
  widthMeters,
  pavementMinMeters,
  pavementMaxMeters
) {
  if (![lateralOffsetMeters, headingErrorRadians, lengthMeters, widthMeters,
    pavementMinMeters, pavementMaxMeters].every(Number.isFinite) ||
    lengthMeters <= 0 || widthMeters <= 0 ||
    pavementMaxMeters <= pavementMinMeters) {
    throw new RangeError('La huella y los límites del pavimento deben ser finitos y válidos.');
  }
  const halfEnvelope = vehicleSweptHalfEnvelopeMeters(
    lengthMeters,
    widthMeters,
    headingErrorRadians
  );
  return Math.min(
    lateralOffsetMeters - halfEnvelope - pavementMinMeters,
    pavementMaxMeters - lateralOffsetMeters - halfEnvelope
  );
}

export function wheelContactPavementClearanceMeters(
  wheelSamples,
  contactHalfWidthMeters = 0.15
) {
  if (!Array.isArray(wheelSamples) || wheelSamples.length === 0 ||
    !Number.isFinite(contactHalfWidthMeters) || contactHalfWidthMeters < 0 ||
    wheelSamples.some(sample => !sample ||
      ![
        sample.lateralOffsetMeters,
        sample.pavementMinMeters,
        sample.pavementMaxMeters
      ].every(Number.isFinite) ||
      sample.pavementMaxMeters <= sample.pavementMinMeters)) {
    throw new RangeError('Los contactos de rueda y los límites del pavimento deben ser finitos y válidos.');
  }
  return Math.min(...wheelSamples.map(sample => Math.min(
    sample.lateralOffsetMeters - contactHalfWidthMeters -
      sample.pavementMinMeters,
    sample.pavementMaxMeters - sample.lateralOffsetMeters -
      contactHalfWidthMeters
  )));
}

export function vehicleSweptHalfEnvelopeMeters(
  lengthMeters,
  widthMeters,
  headingErrorRadians
) {
  if (![lengthMeters, widthMeters, headingErrorRadians].every(Number.isFinite) ||
    lengthMeters <= 0 || widthMeters <= 0) {
    throw new RangeError('Las dimensiones y el rumbo del vehículo deben ser finitos y válidos.');
  }
  return (
    widthMeters * Math.abs(Math.cos(headingErrorRadians)) +
    lengthMeters * Math.abs(Math.sin(headingErrorRadians))
  ) / 2;
}

export function projectedObstacleFootprintBounds(
  points,
  tangentX,
  tangentZ
) {
  if (!points || !Number.isInteger(points.length) || points.length < 2 ||
    points.length % 2 !== 0 ||
    ![tangentX, tangentZ].every(Number.isFinite)) {
    throw new RangeError('Los vértices del obstáculo y la tangente deben ser válidos.');
  }
  const tangentLength = Math.hypot(tangentX, tangentZ);
  if (tangentLength <= 1e-8) {
    throw new RangeError('La tangente de la ruta debe tener una longitud válida.');
  }

  const normalizedTangentX = tangentX / tangentLength;
  const normalizedTangentZ = tangentZ / tangentLength;
  const normalX = -normalizedTangentZ;
  const normalZ = normalizedTangentX;
  let minAlongMeters = Infinity;
  let maxAlongMeters = -Infinity;
  let minLateralMeters = Infinity;
  let maxLateralMeters = -Infinity;

  for (let index = 0; index < points.length; index += 2) {
    const x = points[index];
    const z = points[index + 1];
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      throw new RangeError('Las coordenadas de los vértices del obstáculo deben ser finitas.');
    }
    const along = x * normalizedTangentX + z * normalizedTangentZ;
    const lateral = x * normalX + z * normalZ;
    minAlongMeters = Math.min(minAlongMeters, along);
    maxAlongMeters = Math.max(maxAlongMeters, along);
    minLateralMeters = Math.min(minLateralMeters, lateral);
    maxLateralMeters = Math.max(maxLateralMeters, lateral);
  }

  return {
    centerAlongMeters: (minAlongMeters + maxAlongMeters) / 2,
    centerLateralMeters: (minLateralMeters + maxLateralMeters) / 2,
    halfAlongMeters: (maxAlongMeters - minAlongMeters) / 2,
    halfLateralMeters: (maxLateralMeters - minLateralMeters) / 2
  };
}

export function approachTrafficSpeed(
  currentSpeedMps,
  targetSpeedMps,
  deltaSeconds,
  maximumAcceleration,
  comfortableDeceleration
) {
  if (![currentSpeedMps, targetSpeedMps, deltaSeconds, maximumAcceleration,
    comfortableDeceleration].every(Number.isFinite) ||
    currentSpeedMps < 0 || targetSpeedMps < 0 || deltaSeconds < 0 ||
    maximumAcceleration < 0 || comfortableDeceleration < 0) {
    throw new RangeError('Los parámetros de movimiento del vehículo deben ser finitos y no negativos.');
  }
  const speedChange = targetSpeedMps - currentSpeedMps;
  const maximumChange = speedChange >= 0
    ? maximumAcceleration * deltaSeconds
    : comfortableDeceleration * deltaSeconds;
  return currentSpeedMps + Math.sign(speedChange) * Math.min(
    Math.abs(speedChange),
    maximumChange
  );
}

export function initialTrafficSpeedMps(
  simulationMode,
  kinematicSpeedMps,
  startFromRest = false
) {
  if (!['kinematic', 'assisted', 'dynamic', 'steered', 'normative',
    'manual-maneuver', 'follow-axis'].includes(simulationMode) ||
    !Number.isFinite(kinematicSpeedMps) || kinematicSpeedMps < 0 ||
    typeof startFromRest !== 'boolean') {
    throw new RangeError('El modelo y la velocidad inicial del tráfico deben ser válidos.');
  }
  if (startFromRest) return 0;
  return simulationMode === 'kinematic' ? kinematicSpeedMps : 0;
}

export function brakingSpeedLimit(targetSpeedMps, distanceMeters, decelerationMps2) {
  if (![targetSpeedMps, distanceMeters, decelerationMps2].every(Number.isFinite) ||
    targetSpeedMps < 0 || distanceMeters < 0 || decelerationMps2 < 0) {
    throw new RangeError('La distancia y los parámetros de frenado deben ser finitos y no negativos.');
  }
  return Math.sqrt(targetSpeedMps ** 2 + 2 * decelerationMps2 * distanceMeters);
}

export function obstacleApproachSpeedLimit(
  targetSpeedMps,
  currentSpeedMps,
  distanceToCenterMeters,
  vehicleLengthMeters,
  obstacleLengthMeters,
  reactionTimeSeconds,
  safetyMarginMeters,
  decelerationMps2
) {
  if (![targetSpeedMps, currentSpeedMps, distanceToCenterMeters,
    vehicleLengthMeters, obstacleLengthMeters, reactionTimeSeconds,
    safetyMarginMeters, decelerationMps2].every(Number.isFinite) ||
    targetSpeedMps < 0 || currentSpeedMps < 0 ||
    distanceToCenterMeters < 0 || vehicleLengthMeters <= 0 ||
    obstacleLengthMeters < 0 || reactionTimeSeconds < 0 ||
    safetyMarginMeters < 0 || decelerationMps2 <= 0) {
    throw new RangeError('Los datos de frenado ante obstáculos deben ser válidos.');
  }
  const distanceToObstacleFace = distanceToCenterMeters -
    (vehicleLengthMeters + obstacleLengthMeters) / 2;
  const availableBrakingDistance = Math.max(
    0,
    distanceToObstacleFace -
      currentSpeedMps * reactionTimeSeconds -
      safetyMarginMeters
  );
  return brakingSpeedLimit(
    targetSpeedMps,
    availableBrakingDistance,
    decelerationMps2
  );
}

export function lateralEdgeApproachSpeedLimit(
  currentSpeedMps,
  edgeClearanceMeters,
  lateralSpeedTowardEdgeMps,
  decelerationMps2,
  reactionTimeSeconds,
  safetyMarginMeters
) {
  if (![currentSpeedMps, edgeClearanceMeters, lateralSpeedTowardEdgeMps,
    decelerationMps2, reactionTimeSeconds, safetyMarginMeters]
    .every(Number.isFinite) ||
    currentSpeedMps < 0 ||
    lateralSpeedTowardEdgeMps < 0 || decelerationMps2 <= 0 ||
    reactionTimeSeconds < 0 || safetyMarginMeters < 0) {
    throw new RangeError('Los datos de frenado ante el borde deben ser válidos.');
  }
  if (edgeClearanceMeters <= safetyMarginMeters) return 0;
  if (lateralSpeedTowardEdgeMps <= 1e-6) return Infinity;
  const timeToEdgeSeconds =
    (edgeClearanceMeters - safetyMarginMeters) /
    lateralSpeedTowardEdgeMps;
  const availableBrakingDistance = currentSpeedMps *
    Math.max(0, timeToEdgeSeconds - reactionTimeSeconds);
  return brakingSpeedLimit(0, availableBrakingDistance, decelerationMps2);
}

export function normativeSteeringLookAheadMeters(
  baseDistanceMeters,
  curvaturePerMeter,
  lateralTrackingErrorMeters
) {
  if (![baseDistanceMeters, curvaturePerMeter, lateralTrackingErrorMeters]
    .every(Number.isFinite) || baseDistanceMeters <= 0) {
    throw new RangeError('Los datos del seguimiento lateral deben ser finitos y válidos.');
  }
  const curvatureDemand = Math.abs(curvaturePerMeter) *
    baseDistanceMeters * 1.5;
  const lateralErrorDemand = Math.abs(lateralTrackingErrorMeters) * 0.8;
  return Math.max(
    Math.min(6, baseDistanceMeters),
    baseDistanceMeters / (1 + curvatureDemand + lateralErrorDemand)
  );
}

export function isTrafficObstacleCorridorComponent(key, label) {
  const componentKey = typeof key === 'string' ? key.trim() : '';
  const componentLabel = typeof label === 'string' ? label.trim() : '';
  if (/^wall[\s_-]*fill$/i.test(componentKey) ||
    /relleno[\s_-]*muro/i.test(componentLabel)) {
    return false;
  }
  return /wall|muro|sardin|curb|bordillo|guardrail|barrera|rompe|resalto|lomo|bump|hump|obst[aá]culo|parapet/i
    .test(`${componentKey} ${componentLabel}`);
}

export function isTrafficSpeedBumpName(name) {
  return typeof name === 'string' &&
    /rompe[\s_-]*muell|speed[\s_-]*(?:bump|hump)|lomo[\s_-]*de[\s_-]*toro|resalto(?:[\s_-]*(?:f[ií]sico|de[\s_-]*velocidad))?/i.test(name);
}

export function curveEntryBrakingSpeedLimit(
  curveSpeedMps,
  distanceToCurveMeters,
  vehicleLengthMeters,
  decelerationMps2
) {
  if (!Number.isFinite(vehicleLengthMeters) || vehicleLengthMeters <= 0) {
    throw new RangeError('La longitud del vehículo debe ser finita y positiva.');
  }
  const distanceUntilFrontEntersCurve = Math.max(
    0,
    distanceToCurveMeters - vehicleLengthMeters / 2
  );
  return brakingSpeedLimit(
    curveSpeedMps,
    distanceUntilFrontEntersCurve,
    decelerationMps2
  );
}

export function followingSpeedLimit(
  currentSpeedMps,
  leadingSpeedMps,
  gapMeters,
  minimumGapMeters,
  timeHeadwaySeconds,
  comfortableDeceleration
) {
  if (![currentSpeedMps, leadingSpeedMps, gapMeters, minimumGapMeters,
    timeHeadwaySeconds, comfortableDeceleration].every(Number.isFinite) ||
    currentSpeedMps < 0 || leadingSpeedMps < 0 || gapMeters < 0 ||
    minimumGapMeters < 0 || timeHeadwaySeconds <= 0 ||
    comfortableDeceleration <= 0) {
    throw new RangeError('Los parámetros de seguimiento entre vehículos deben ser finitos y válidos.');
  }
  const closingSpeed = Math.max(0, currentSpeedMps - leadingSpeedMps);
  const desiredGap = minimumGapMeters + currentSpeedMps * timeHeadwaySeconds +
    currentSpeedMps * closingSpeed /
    (2 * Math.sqrt(1.5 * comfortableDeceleration));
  return Math.max(
    0,
    leadingSpeedMps + (gapMeters - desiredGap) / timeHeadwaySeconds
  );
}

export function followingTravelDistanceLimit(
  distanceAheadMeters,
  vehicleLengthMeters,
  leadingVehicleLengthMeters,
  leadingSpeedMps,
  deltaSeconds,
  minimumGapMeters = 2
) {
  if (![distanceAheadMeters, vehicleLengthMeters, leadingVehicleLengthMeters,
    leadingSpeedMps, deltaSeconds, minimumGapMeters].every(Number.isFinite) ||
    distanceAheadMeters < 0 || vehicleLengthMeters < 0 ||
    leadingVehicleLengthMeters < 0 || leadingSpeedMps < 0 ||
    deltaSeconds < 0 || minimumGapMeters < 0) {
    throw new RangeError('Los parámetros para limitar la distancia de seguimiento deben ser finitos y no negativos.');
  }
  const requiredCenterDistance =
    (vehicleLengthMeters + leadingVehicleLengthMeters) / 2 + minimumGapMeters;
  return Math.max(
    0,
    distanceAheadMeters + leadingSpeedMps * deltaSeconds - requiredCenterDistance
  );
}

export function opposingTrafficSpeedLimit(
  currentSpeedMps,
  opposingSpeedMps,
  availableGapMeters,
  ownDecelerationMps2,
  opposingDecelerationMps2,
  safetyBufferMeters = 2
) {
  if (![currentSpeedMps, opposingSpeedMps, availableGapMeters,
    ownDecelerationMps2, opposingDecelerationMps2, safetyBufferMeters]
    .every(Number.isFinite) ||
    currentSpeedMps < 0 || opposingSpeedMps < 0 || availableGapMeters < 0 ||
    ownDecelerationMps2 <= 0 || opposingDecelerationMps2 <= 0 ||
    safetyBufferMeters < 0) {
    throw new RangeError('Los parámetros de frenado ante tráfico opuesto deben ser finitos y válidos.');
  }
  const safeDistance = Math.max(0, availableGapMeters - safetyBufferMeters);
  const opposingStoppingDistance =
    opposingSpeedMps ** 2 / (2 * opposingDecelerationMps2);
  const ownStoppingDistance = Math.max(0, safeDistance - opposingStoppingDistance);
  return Math.sqrt(2 * ownDecelerationMps2 * ownStoppingDistance);
}

export function opposingTrafficWithinLookahead(
  distanceAheadMeters,
  ownSpeedMps,
  opposingSpeedMps,
  ownLengthMeters,
  opposingLengthMeters
) {
  if (![distanceAheadMeters, ownSpeedMps, opposingSpeedMps,
    ownLengthMeters, opposingLengthMeters].every(Number.isFinite) ||
    ownSpeedMps < 0 || opposingSpeedMps < 0 ||
    ownLengthMeters <= 0 || opposingLengthMeters <= 0) {
    throw new RangeError('La distancia y los datos del tráfico contrario deben ser válidos.');
  }
  if (distanceAheadMeters < 0) return false;
  const clearanceHorizonMeters =
    (ownSpeedMps + opposingSpeedMps) * 10 +
    (ownLengthMeters + opposingLengthMeters) / 2 +
    30;
  return distanceAheadMeters <= clearanceHorizonMeters;
}

export function hasSafeLateralSeparation(
  lateralSeparation,
  firstVehicleWidth,
  secondVehicleWidth,
  safetyMargin = 0.25
) {
  if (![lateralSeparation, firstVehicleWidth, secondVehicleWidth, safetyMargin]
    .every(Number.isFinite) ||
    lateralSeparation < 0 || firstVehicleWidth < 0 ||
    secondVehicleWidth < 0 || safetyMargin < 0) {
    throw new RangeError('Los parámetros de separación lateral deben ser finitos y no negativos.');
  }
  return lateralSeparation >=
    (firstVehicleWidth + secondVehicleWidth) / 2 + safetyMargin;
}

export function trafficLaneOffsetBounds(
  pavementMin,
  pavementMax,
  pavementCenter,
  direction,
  normalSign,
  vehicleHalfWidth
) {
  if (![pavementMin, pavementMax, pavementCenter, direction, normalSign,
    vehicleHalfWidth].every(Number.isFinite) ||
    pavementMax < pavementMin || direction === 0 || normalSign === 0 ||
    vehicleHalfWidth < 0) {
    throw new RangeError('Los límites del carril deben ser finitos y válidos.');
  }
  const first = (pavementMin + vehicleHalfWidth - pavementCenter) *
    normalSign / direction;
  const second = (pavementMax - vehicleHalfWidth - pavementCenter) *
    normalSign / direction;
  return { min: Math.min(first, second), max: Math.max(first, second) };
}

export function trafficLaneCenterOffsetMeters(
  roadWidthMeters,
  maximumOffsetMeters,
  hasOpposingTraffic
) {
  if (![roadWidthMeters, maximumOffsetMeters].every(Number.isFinite) ||
    roadWidthMeters < 0 || maximumOffsetMeters < 0 ||
    typeof hasOpposingTraffic !== 'boolean') {
    throw new RangeError('El ancho de vía y la condición de tráfico opuesto deben ser válidos.');
  }
  return hasOpposingTraffic
    ? Math.min(roadWidthMeters / 4, maximumOffsetMeters)
    : 0;
}

export function trafficRightmostLaneCenterOffsetMeters(roadWidthMeters, laneCount) {
  if (!Number.isFinite(roadWidthMeters) || roadWidthMeters <= 0 ||
    !Number.isInteger(laneCount) || laneCount < 1 || laneCount > 8) {
    throw new RangeError('El ancho de calzada debe ser positivo y los carriles deben estar entre 1 y 8.');
  }
  return roadWidthMeters * (laneCount - 1) / (2 * laneCount);
}

export function trafficAssignedLaneOffsetMeters(
  pavementMinMeters,
  pavementMaxMeters,
  laneCount,
  direction
) {
  if (![pavementMinMeters, pavementMaxMeters, direction].every(Number.isFinite) ||
    pavementMaxMeters <= pavementMinMeters ||
    !Number.isInteger(laneCount) || laneCount < 1 || laneCount > 8 ||
    (laneCount > 1 && laneCount % 2 !== 0) ||
    Math.abs(direction) !== 1) {
    throw new RangeError('Los límites del pavimento, el número de carriles y el sentido deben ser válidos.');
  }
  const roadWidthMeters = pavementMaxMeters - pavementMinMeters;
  const pavementCenterMeters = (pavementMinMeters + pavementMaxMeters) / 2;
  const rightmostLaneCenterMeters = trafficRightmostLaneCenterOffsetMeters(
    roadWidthMeters,
    laneCount
  );
  return direction * pavementCenterMeters - rightmostLaneCenterMeters;
}

export function resolveTrafficLaneCount(
  configuredLayout,
  detectedLaneCount,
  laneCountsVary = false
) {
  const validConfiguredLayout = configuredLayout === 'auto' ||
    configuredLayout === '1' || configuredLayout === '2' ||
    configuredLayout === '4' || configuredLayout === '6' ||
    configuredLayout === '8';
  if (!validConfiguredLayout || typeof laneCountsVary !== 'boolean') {
    throw new RangeError('La configuración de carriles debe ser válida.');
  }
  if (configuredLayout !== 'auto') return Number(configuredLayout);
  const validDetectedCount = detectedLaneCount === 1 ||
    (Number.isInteger(detectedLaneCount) &&
      detectedLaneCount >= 2 && detectedLaneCount <= 8 &&
      detectedLaneCount % 2 === 0);
  if (laneCountsVary ||
    !validDetectedCount) {
    return null;
  }
  return detectedLaneCount;
}

export function trafficLaneOffsetFromAxisMeters(
  axisOffsetMeters,
  pavementCenterOffsetMeters,
  direction,
  normalSign
) {
  if (![axisOffsetMeters, pavementCenterOffsetMeters, direction, normalSign]
    .every(Number.isFinite) || direction === 0 || normalSign === 0) {
    throw new RangeError('Los desplazamientos desde el eje y el sentido deben ser válidos.');
  }
  return axisOffsetMeters - pavementCenterOffsetMeters * normalSign / direction;
}

export function trafficLateralOffsetForMode(mode, offsetMeters) {
  return mode === 'steered' || mode === 'normative' ? 0 : offsetMeters;
}

export function signedRouteLateralOffsetMeters(
  pointX,
  pointZ,
  routeX,
  routeZ,
  tangentX,
  tangentZ,
  normalSign = 1
) {
  const values = [
    pointX,
    pointZ,
    routeX,
    routeZ,
    tangentX,
    tangentZ,
    normalSign
  ];
  const tangentLength = Math.hypot(tangentX, tangentZ);
  if (!values.every(Number.isFinite) || tangentLength <= 1e-8) {
    throw new RangeError('La posición y tangente de la ruta deben ser válidas.');
  }
  const normalX = -tangentZ / tangentLength;
  const normalZ = tangentX / tangentLength;
  return (
    (pointX - routeX) * normalX +
    (pointZ - routeZ) * normalZ
  ) * normalSign;
}

export function analyzeTrafficRoadSections(crossSections) {
  if (!Array.isArray(crossSections)) {
    throw new TypeError('Las secciones transversales deben ser una lista.');
  }

  const sections = [];
  let invalidStationCount = 0;
  let missingPavementCount = 0;
  let invalidPavementCount = 0;
  crossSections.forEach(section => {
    if (!section || !Number.isFinite(section.station)) {
      invalidStationCount++;
      return;
    }

    const pavementSurfaces = (Array.isArray(section.surfaces)
      ? section.surfaces
      : []).filter(surface =>
      isTrafficPavementSurfaceName(surface?.name)
    );
    if (!pavementSurfaces.length) {
      missingPavementCount++;
      return;
    }

    const intervals = [];
    let hasInvalidSurface = false;
    pavementSurfaces.forEach(surface => {
      if (!Array.isArray(surface.points) || surface.points.length < 2) {
        hasInvalidSurface = true;
        return;
      }
      const offsets = surface.points.map(point => point?.offset);
      if (!offsets.every(Number.isFinite)) {
        hasInvalidSurface = true;
        return;
      }
      const min = Math.min(...offsets);
      const max = Math.max(...offsets);
      if (max <= min) {
        hasInvalidSurface = true;
        return;
      }
      intervals.push({ min, max });
    });

    if (hasInvalidSurface || !intervals.length) {
      invalidPavementCount++;
      return;
    }
    sections.push({
      station: section.station,
      min: Math.min(...intervals.map(interval => interval.min)),
      max: Math.max(...intervals.map(interval => interval.max))
    });
  });

  sections.sort((first, second) => first.station - second.station);
  let duplicateStationCount = 0;
  const uniqueStations = [];
  sections.forEach(section => {
    const previous = uniqueStations[uniqueStations.length - 1];
    if (Number.isFinite(previous) && section.station - previous <= 1e-6) {
      duplicateStationCount++;
      return;
    }
    uniqueStations.push(section.station);
  });

  const gaps = uniqueStations.slice(1).map((station, index) =>
    station - uniqueStations[index]
  );
  const sortedGaps = [...gaps].sort((first, second) => first - second);
  const middleGap = Math.floor(sortedGaps.length / 2);
  const medianGapMeters = sortedGaps.length
    ? sortedGaps.length % 2
      ? sortedGaps[middleGap]
      : (sortedGaps[middleGap - 1] + sortedGaps[middleGap]) / 2
    : null;
  const unusualGapThreshold = Number.isFinite(medianGapMeters)
    ? Math.max(10, medianGapMeters * 3)
    : Infinity;
  const unusualGaps = gaps.filter(gap => gap > unusualGapThreshold);

  return {
    sections,
    sourceSectionCount: crossSections.length,
    validSectionCount: sections.length,
    invalidStationCount,
    missingPavementCount,
    invalidPavementCount,
    duplicateStationCount,
    medianGapMeters,
    unusualGapCount: unusualGaps.length,
    largestGapMeters: gaps.length ? Math.max(...gaps) : null,
    coverageStartStation: uniqueStations[0] ?? null,
    coverageEndStation: uniqueStations[uniqueStations.length - 1] ?? null
  };
}

export function sweptVehicleLaneOffsetBounds(
  pavementMin,
  pavementMax,
  vehicleHalfWidth,
  outsideSweepMeters
) {
  if (![pavementMin, pavementMax, vehicleHalfWidth, outsideSweepMeters]
    .every(Number.isFinite) ||
    pavementMax < pavementMin || vehicleHalfWidth < 0) {
    throw new RangeError('Los límites y la envolvente del vehículo deben ser válidos.');
  }
  const min = pavementMin + vehicleHalfWidth -
    Math.min(0, outsideSweepMeters);
  const max = pavementMax - vehicleHalfWidth -
    Math.max(0, outsideSweepMeters);
  return min <= max ? { min, max } : null;
}

export function isTrafficPavementSurfaceName(name) {
  return typeof name === 'string' &&
    /asphalt|asfalto|pavimento|concreto.?pavimento/i.test(name);
}

export function getTrafficCameraAdjustment(settings, vehicleLength) {
  const { eyeHeight, lookAhead, yaw, lateralOffset } = settings;
  if (![eyeHeight, lookAhead, yaw, lateralOffset, vehicleLength].every(Number.isFinite) ||
    vehicleLength < 0) {
    throw new RangeError('Los ajustes de cámara y la longitud del vehículo deben ser finitos.');
  }
  const boundedLeadFraction = Math.min(
    0.2,
    Math.max(-0.1, (lookAhead - 40) / 160)
  );
  return {
    verticalOffset: eyeHeight - 1.6,
    leadDistance: boundedLeadFraction * vehicleLength,
    yawRadians: yaw * Math.PI / 180,
    lateralOffset
  };
}

export function getFollowedVehicleState(progress, speedKmh, direction, loop) {
  if (![progress, speedKmh, direction].every(Number.isFinite) ||
    speedKmh < 0 || direction === 0 || typeof loop !== 'boolean') {
    throw new RangeError('El estado del vehículo seguido debe ser finito y válido.');
  }
  const boundedProgress = Math.min(1, Math.max(0, progress));
  const reachedEnd = !loop && (direction < 0 ? boundedProgress <= 0 : boundedProgress >= 1);
  return {
    progress: boundedProgress,
    speedKmh: reachedEnd ? 0 : speedKmh,
    reachedEnd
  };
}

export function inferWheelAxleDirection(size) {
  const axes = ['x', 'y', 'z'];
  const axle = axes.reduce((smallest, axis) =>
    size[axis] < size[smallest] ? axis : smallest,
  axes[0]);
  return {
    x: axle === 'x' ? 1 : 0,
    y: axle === 'y' ? 1 : 0,
    z: axle === 'z' ? 1 : 0
  };
}
