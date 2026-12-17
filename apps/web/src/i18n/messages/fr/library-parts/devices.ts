import type { devices as en } from '../../en/library-parts/devices';
import type { Translation } from '../../types';

const ledColors = { red: 'Rouge (Vf ≈ 1.9 V à 10 mA)', yellow: 'Jaune (Vf ≈ 2.0 V à 10 mA)', green: 'Vert (Vf ≈ 2.1 V à 10 mA)', blue: 'Bleu (Vf ≈ 3.0 V à 10 mA)', white: 'Blanc (Vf ≈ 3.1 V à 10 mA)' };

export const devices: Translation<typeof en> = {
  schottky: {
    name: 'Diode Schottky',
    description: 'Diode Schottky générique de faible puissance (classe 1N5819 / BAT54) : faible tension directe, ≈0.3 V à 10 mA et ≈0.37 V à 100 mA ; tension de claquage 40 V.',
    simulationModel: 'Élément SPICE D, modèle Schottky générique',
  },
  push_button: {
    name: 'Bouton-poussoir',
    description:
      'Bouton-poussoir momentané (normalement ouvert, comme un interrupteur tactile de 6 mm). Modélisé comme une résistance : résistance passante lorsqu’il est appuyé, résistance bloquée lorsqu’il est relâché. Choisissez Appuyé ou Relâché et relancez la simulation.',
    simulationModel: 'Élément SPICE R (Ron appuyé, Roff relâché)',
    params: {
      state: { label: 'État' },
      ron: { label: 'Résistance fermé', description: 'Résistance de contact lorsqu’il est appuyé (interrupteurs tactiles : ≤ 100 mΩ).' },
      roff: { label: 'Résistance ouvert', description: 'Résistance d’isolement lorsqu’il est relâché (interrupteurs tactiles : ≥ 100 MΩ).' },
    },
    options: {
      state: { released: 'Relâché (ouvert)', pressed: 'Appuyé (fermé)' },
    },
  },
  switch_spdt: {
    name: 'Inverseur (SPDT)',
    description:
      'Inverseur unipolaire à deux directions : COM est relié à la position A ou à la position B. Modélisé par deux résistances : résistance passante vers la position choisie, résistance bloquée vers l’autre. Changez la position et relancez la simulation.',
    simulationModel: 'Deux éléments SPICE R depuis COM (Ron vers la position choisie, Roff vers l’autre) derrière une source de 0 V qui mesure le courant de COM',
    params: {
      position: { label: 'Position' },
      ron: { label: 'Résistance fermé' },
      roff: { label: 'Résistance ouvert' },
    },
    options: {
      position: { A: 'A (COM–A fermé)', B: 'B (COM–B fermé)' },
    },
  },
  seven_segment_cc: {
    name: 'Afficheur 7 segments cathode commune (LED)',
    description:
      'Afficheur 7 segments à LED d’un chiffre, 0.56", à cathode commune : huit LED (a–g, dp) dont les cathodes sont reliées à CC (broches 3 et 8). Commandez un segment à l’état haut à travers une résistance, avec CC à la masse. Chaque segment est un modèle de LED générique de la couleur choisie.',
    simulationModel:
      'Huit éléments SPICE D (modèle de LED générique de la couleur choisie) des broches de segment vers la cathode commune, derrière une source de 0 V qui mesure le courant commun',
    params: {
      color: { label: 'Couleur' },
    },
    options: {
      color: ledColors,
    },
  },
  seven_segment_ca: {
    name: 'Afficheur 7 segments anode commune (LED)',
    description:
      'Afficheur 7 segments à LED d’un chiffre, 0.56", à anode commune : huit LED (a–g, dp) dont les anodes sont reliées à CA (broches 3 et 8). Reliez CA à l’alimentation et tirez un segment à l’état bas à travers une résistance. Chaque segment est un modèle de LED générique de la couleur choisie.',
    simulationModel:
      'Huit éléments SPICE D (modèle de LED générique de la couleur choisie) de l’anode commune vers les broches de segment, derrière une source de 0 V qui mesure le courant commun',
    params: {
      color: { label: 'Couleur' },
    },
    options: {
      color: ledColors,
    },
  },
};
