export const ROAD_DESIGN_STANDARDS = [
  {
    id: 'dg-2018-paved',
    label: 'DG-2018 · carretera pavimentada',
    reference: 'Manual DG-2018, Tabla 302.02',
    laneWidthsMeters: [3, 3.3, 3.6],
    laneWidthReference: 'Manual DG-2018, sección 304.03.01',
    profiles: [
      {
        id: 'urban-emax-4',
        label: 'Área urbana · eMáx 4%',
        maxSuperelevationPercent: 4,
        minimumRadii: [
          [30, 35], [40, 60], [50, 100], [60, 150], [70, 215],
          [80, 280], [90, 375], [100, 495], [110, 635], [120, 875],
          [130, 1110]
        ]
      },
      {
        id: 'rural-ice-emax-6',
        label: 'Área rural con peligro de hielo · eMáx 6%',
        maxSuperelevationPercent: 6,
        minimumRadii: [
          [30, 30], [40, 55], [50, 90], [60, 135], [70, 195],
          [80, 255], [90, 335], [100, 440], [110, 560], [120, 755],
          [130, 950]
        ]
      },
      {
        id: 'rural-flat-emax-8',
        label: 'Área rural plana u ondulada · eMáx 8%',
        maxSuperelevationPercent: 8,
        minimumRadii: [
          [30, 30], [40, 50], [50, 85], [60, 125], [70, 175],
          [80, 230], [90, 305], [100, 395], [110, 500], [120, 670],
          [130, 835]
        ]
      },
      {
        id: 'rural-mountainous-emax-12',
        label: 'Área rural accidentada o escarpada · eMáx 12%',
        maxSuperelevationPercent: 12,
        minimumRadii: [
          [30, 25], [40, 45], [50, 70], [60, 105], [70, 150],
          [80, 195], [90, 255], [100, 330], [110, 415], [120, 540],
          [130, 665]
        ]
      }
    ]
  },
  {
    id: 'low-volume-unpaved',
    label: 'Carretera no pavimentada de bajo volumen',
    reference: 'Manual de carreteras no pavimentadas de bajo volumen, Cuadro 3.2.6.1b',
    profiles: [
      {
        id: 'unpaved-emax-4',
        label: 'No pavimentada · eMáx 4%',
        maxSuperelevationPercent: 4,
        minimumRadii: [[20, 15], [30, 35], [40, 60], [50, 100], [60, 150]]
      },
      {
        id: 'unpaved-emax-6',
        label: 'No pavimentada · eMáx 6%',
        maxSuperelevationPercent: 6,
        minimumRadii: [[20, 15], [30, 30], [40, 55], [50, 90], [60, 135]]
      },
      {
        id: 'unpaved-emax-8',
        label: 'No pavimentada · eMáx 8%',
        maxSuperelevationPercent: 8,
        minimumRadii: [[20, 10], [30, 30], [40, 50], [50, 80], [60, 125]]
      },
      {
        id: 'unpaved-emax-10',
        label: 'No pavimentada · eMáx 10%',
        maxSuperelevationPercent: 10,
        minimumRadii: [[20, 10], [30, 25], [40, 45], [50, 75], [60, 115]]
      },
      {
        id: 'unpaved-emax-12',
        label: 'No pavimentada · eMáx 12%',
        maxSuperelevationPercent: 12,
        minimumRadii: [[20, 10], [30, 25], [40, 45], [50, 70], [60, 105]]
      }
    ]
  }
];

export const DG2018_DESIGN_VEHICLES = [
  {
    id: 'vl',
    label: 'Vehículo ligero (VL)',
    frontToRearAxleMeters: 4.3,
    minimumOuterWheelRadiusMeters: 7.3,
    turningPath180: {
      outerVehicleRadiusMeters: 7.88,
      innerVehicleRadiusMeters: 4.51,
      innerWheelRadiusMeters: 4.66,
      maximumSteeringAngleDegrees: 27.7
    }
  },
  {
    id: 'b2',
    label: 'Ómnibus de dos ejes (B2)',
    frontToRearAxleMeters: 10.55,
    minimumOuterWheelRadiusMeters: 12.8,
    turningPath180: {
      outerVehicleRadiusMeters: 14.37,
      innerWheelRadiusMeters: 7.3,
      maximumSteeringAngleDegrees: 39.3
    }
  },
  {
    id: 'b3-1',
    label: 'Ómnibus de tres ejes (B3-1)',
    frontToRearAxleMeters: 9.95,
    minimumOuterWheelRadiusMeters: 13.7,
    turningPath180: {
      outerVehicleRadiusMeters: 15.15,
      innerWheelRadiusMeters: 8.87,
      maximumSteeringAngleDegrees: 33.2
    }
  },
  {
    id: 'b4-1',
    label: 'Ómnibus de cuatro ejes (B4-1)',
    frontToRearAxleMeters: 10.95,
    minimumOuterWheelRadiusMeters: 13.7,
    turningPath180: {
      outerVehicleRadiusMeters: 15.72,
      innerWheelRadiusMeters: 8.74,
      maximumSteeringAngleDegrees: 34.1
    }
  },
  {
    id: 'ba-1',
    label: 'Ómnibus articulado (BA-1)',
    frontToRearAxleMeters: null,
    minimumOuterWheelRadiusMeters: 12.8,
    turningPath180: {
      outerVehicleRadiusMeters: 14.33,
      innerVehicleRadiusMeters: 7.72,
      maximumSteeringAngleDegrees: 31.4,
      articulationAnglesDegrees: [33.6]
    },
    articulated: true
  },
  {
    id: 't2s1',
    label: 'Semirremolque simple (T2S1)',
    frontToRearAxleMeters: null,
    minimumOuterWheelRadiusMeters: 13.7,
    turningPath180: {
      outerVehicleRadiusMeters: 14.27,
      innerVehicleRadiusMeters: 2.22,
      maximumSteeringAngleDegrees: 25.9,
      articulationAnglesDegrees: [65.4]
    },
    articulated: true
  },
  {
    id: 'c2r1',
    label: 'Camión con remolque simple (C2R1)',
    frontToRearAxleMeters: null,
    minimumOuterWheelRadiusMeters: 12.8,
    turningPath180: {
      outerVehicleRadiusMeters: 13.74,
      innerVehicleRadiusMeters: 1.79,
      maximumSteeringAngleDegrees: 50.1,
      articulationAnglesDegrees: [22.2, 52.3]
    },
    articulated: true
  },
  {
    id: 't3s2s2',
    label: 'Semirremolque doble (T3S2S2)',
    frontToRearAxleMeters: null,
    minimumOuterWheelRadiusMeters: 13.7,
    turningPath180: {
      outerVehicleRadiusMeters: 14.22,
      innerVehicleRadiusMeters: 5.53,
      maximumSteeringAngleDegrees: 23.2,
      articulationAnglesDegrees: [35.8, 47]
    },
    articulated: true
  },
  {
    id: 't3s2s1s2',
    label: 'Semirremolque-remolque (T3S2S1S2)',
    frontToRearAxleMeters: null,
    minimumOuterWheelRadiusMeters: 13.7,
    turningPath180: {
      outerVehicleRadiusMeters: 14.22,
      innerVehicleRadiusMeters: 6.68,
      maximumSteeringAngleDegrees: 23.4,
      articulationAnglesDegrees: [29.9, 20.3, 32.9]
    },
    articulated: true
  },
  {
    id: 't3s3',
    label: 'Semirremolque simple (T3S3)',
    frontToRearAxleMeters: null,
    minimumOuterWheelRadiusMeters: 13.7,
    turningPath180: {
      outerVehicleRadiusMeters: 14.22,
      innerVehicleRadiusMeters: 3.24,
      maximumSteeringAngleDegrees: 23.2,
      articulationAnglesDegrees: [62.1]
    },
    articulated: true
  }
];

export function roadDesignStandardById(id) {
  return ROAD_DESIGN_STANDARDS.find(standard => standard.id === id) || null;
}

export function dg2018DesignVehicleById(id) {
  return DG2018_DESIGN_VEHICLES.find(vehicle => vehicle.id === id) || null;
}

export function roadDesignProfileById(standardId, profileId) {
  return roadDesignStandardById(standardId)?.profiles.find(
    profile => profile.id === profileId
  ) || null;
}
