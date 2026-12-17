import type { analogIcs as en } from '../../en/library-parts/analog-ics';
import type { Translation } from '../../types';

const mosfetModel = 'Élément SPICE M (niveau 1, substrat relié à la source), sources de 0 V qui mesurent les courants de drain et de source';
const kp = { label: 'Paramètre de transconductance (KP)', description: 'Courant de saturation ID = KP/2 · (VGS − VTO)² · (1 + λ·VDS).' };
const lambda = { label: 'Modulation de longueur de canal (λ)' };

export const analogIcs: Translation<typeof en> = {
  nmos: {
    name: 'MOSFET canal N',
    description:
      'MOSFET canal N à enrichissement, générique petit signal (classe 2N7000 / 2N7002) : seuil ≈ 2 V, résistance à l’état passant d’environ 1.25 Ω à VGS = 10 V. Le substrat est relié à la source (diode de structure incluse).',
    simulationModel: mosfetModel,
    params: {
      vth: { label: 'Tension de seuil (VTO)', description: 'Tension grille–source à partir de laquelle le canal commence à conduire.' },
      kp,
      lambda,
    },
  },
  pmos: {
    name: 'MOSFET canal P',
    description:
      'MOSFET canal P à enrichissement, générique petit signal (classe BSS84) : seuil ≈ −1.7 V, résistance à l’état passant d’environ 6 Ω à VGS = −5 V. Le substrat est relié à la source (diode de structure incluse).',
    simulationModel: mosfetModel,
    params: {
      vth: { label: 'Tension de seuil (VTO)', description: 'Tension grille–source à partir de laquelle le canal commence à conduire (négative pour un MOSFET canal P).' },
      kp,
      lambda,
    },
  },
  opamp: {
    name: 'Amplificateur opérationnel',
    description:
      'Macromodèle générique d’amplificateur opérationnel simple : gain en boucle ouverte fini (100 dB par défaut), un pôle dominant (produit gain-bande de 1 MHz par défaut), résistances d’entrée et de sortie, et une sortie qui reste à la marge de chaque rail d’alimentation. Consomme environ 1 mA sur les alimentations ; le courant de charge est fourni par V+ ou V−. Le slew rate, l’offset, les courants de polarisation, les limites de mode commun en entrée et la limitation du courant de sortie ne sont pas modélisés.',
    simulationModel:
      'Macromodèle à base de primitives SPICE : résistance d’entrée, étage de gain VCVS avec un pôle RC référencé à mi-alimentation, diodes d’écrêtage aux rails d’alimentation moins la marge, et étage de sortie classe AB alimenté par V+ et V−',
    params: {
      gain: { label: 'Gain en boucle ouverte' },
      gbw: { label: 'Produit gain-bande' },
      rin: { label: 'Résistance d’entrée', description: 'Résistance différentielle entre IN+ et IN−.' },
      rout: { label: 'Résistance de sortie', description: 'Résistance de sortie en boucle ouverte.' },
      headroom: {
        label: 'Marge de sortie',
        description: 'Distance minimale entre la sortie et chaque rail d’alimentation : elle varie entre V− + marge et V+ − marge (moins en charge).',
      },
    },
  },
  regulator_78xx: {
    name: 'Régulateur linéaire (78xx)',
    description:
      'Régulateur de tension linéaire positif fixe de type 78xx (par ex. 7805). Il lui faut environ 2 V de plus en entrée que la tension de sortie (tension de déchet ≈ 2 V à 1 A) ; en dessous, la sortie suit l’entrée moins la tension de déchet. Environ 5 mA sortent par GND ; le courant de sortie est limité vers 2.3 A. Ni la protection thermique ni la dérive en température ne sont modélisées.',
    simulationModel:
      'Macromodèle à base de primitives SPICE : référence de 1.25 V, amplificateur d’erreur VCVS avec un transistor de dérivation, source de courant de commande PNP, transistor ballast Darlington NPN avec limitation de courant, diviseur de sortie ; des sources de 0 V mesurent les courants des broches',
    params: {
      voltage: { label: 'Tension de sortie' },
    },
    options: {
      voltage: { '3.3': '3.3 V', '5': '5 V', '9': '9 V', '12': '12 V' },
    },
  },
};
