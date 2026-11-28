// Equipment presets. Values are only those published on the linked retailer pages
// (checked 28 Nov 2026). Anything not published is left blank and shown as
// "Check the product manual".

export const LINKS = {
  q0967: 'https://www.altronics.com.au/product/q0967-800w-pv-solar-panel-multimeter',
  qm1504: 'https://www.jaycar.com.au/pv-meter-irradiance/p/QM1504',
  qm1582: 'https://www.jaycar.com.au/solar-power-meter/p/QM1582',
  cer: 'https://cer.gov.au/schemes/renewable-energy-target/small-scale-renewable-energy-scheme/small-scale-renewable-energy-systems/rooftop-solar/solar-panel-testing-program',
  iea: 'https://pvpmc.sandia.gov/app/uploads/sites/243/2022/10/Report-IEA-PVPS-T13-20_2020-Climatic-Rating-of-PV-Modules.pdf',
};

export const PRESETS = [
  {
    id: 'preset-q0967-qm1504',
    preset: true,
    name: 'Altronics Q0967 + Jaycar QM1504',
    testerModel: 'Altronics Q0967 800 W PV Solar Panel Tester',
    minV: 12, maxV: 60, maxA: 35, maxW: 800, minW: 5,
    testerAccuracy: '',
    irrModel: 'Jaycar QM1504 PV meter (irradiance, temperature, tilt, compass)',
    irrAccuracy: '',
    probeModel: 'Temperature probe supplied with QM1504 (2 m cable)',
    probeAccuracy: '',
    calibration: 'Unknown',
    manualsRead: false,
  },
  {
    id: 'preset-q0967-qm1582',
    preset: true,
    name: 'Altronics Q0967 + Jaycar QM1582 + separate probe',
    testerModel: 'Altronics Q0967 800 W PV Solar Panel Tester',
    minV: 12, maxV: 60, maxA: 35, maxW: 800, minW: 5,
    testerAccuracy: '',
    irrModel: 'Jaycar QM1582 solar power meter (irradiance only)',
    irrAccuracy: '',
    probeModel: '',
    probeAccuracy: '',
    calibration: 'Unknown',
    manualsRead: false,
  },
];

export const blankProfile = () => ({
  id: 'eq-' + Date.now().toString(36),
  preset: false,
  name: 'My equipment',
  testerModel: '', minV: '', maxV: '', maxA: '', maxW: '', minW: '',
  testerAccuracy: '', irrModel: '', irrAccuracy: '', probeModel: '', probeAccuracy: '',
  calibration: 'Unknown', manualsRead: false,
});
