export const trafficCounterCategories = [
  { key: 'light', label: 'Autos y camionetas' },
  { key: 'motorcycles', label: 'Motos y motocarros' },
  { key: 'buses', label: 'Buses' },
  { key: 'trucks', label: 'Camiones' },
  { key: 'machinery', label: 'Maquinaria' },
  { key: 'other', label: 'Otros' }
];

const vehicleCategoryByType = new Map([
  ...[
    'car', 'gt500', 'pickup', 'toyotaHilux', 'frontier2016', 'audiA7',
    'baicBJ40', 'rangeRover2018', 'toyotaPrado', 'fordRanger2024',
    'ambulanceChevrolet', 'gmcSierra2500', 'van', 'lincolnMkx', 'gmcK2500',
    'gmcTyphoon', 'fordF150Raptor', 'bmwM3Touring', 'volkswagenCrafter'
  ].map(type => [type, 'light']),
  ['thaiTukTuk', 'motorcycles'],
  ...['irizarI6', 'scaniaTouringBus', 'minibus', 'bus'].map(type => [type, 'buses']),
  ...[
    'krazDumpTruck', 'truck', 'krazMixer', 'krazWaterTanker', 'naftalTruck',
    'scaniaP310', 'tatra815', 'volvoFH12', 'fordTruck1917'
  ].map(type => [type, 'trucks']),
  ...['caterpillar140H', 'wheelLoader', 'jcb3cx'].map(type => [type, 'machinery'])
]);

export function summarizeTrafficVehicles(vehicles) {
  if (!Array.isArray(vehicles)) {
    throw new TypeError('Los vehículos del contador deben ser un arreglo.');
  }

  const categories = Object.fromEntries(
    trafficCounterCategories.map(({ key }) => [key, { ida: 0, vuelta: 0, total: 0 }])
  );
  const summary = { ida: 0, vuelta: 0, total: 0, categories };

  vehicles.forEach(vehicle => {
    if (vehicle?.direction !== 1 && vehicle?.direction !== -1) {
      throw new RangeError('Cada vehículo debe tener un sentido de ruta 1 o -1.');
    }
    const categoryKey = vehicleCategoryByType.get(vehicle.type) || 'other';
    const directionKey = vehicle.direction === 1 ? 'ida' : 'vuelta';
    summary[directionKey]++;
    summary.total++;
    categories[categoryKey][directionKey]++;
    categories[categoryKey].total++;
  });

  return summary;
}
