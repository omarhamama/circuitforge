import type { diag as en, ItemLabels } from '../en/diag';
import { crossVariants, itemVariants, pairVariants, variants } from '../en/diag';
import { plural } from '../types';
import type { Translation } from '../types';

type Texts = Record<string, string>;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** After « {ref} : {label} : » or a field label. */
const parse: Texts = {
  empty: 'la valeur est vide',
  tooLong: 'la valeur est trop longue',
  unknownPrefix: 'préfixe inconnu « {prefix} »',
  notNumber: '« {input} » n’est pas un nombre',
  unexpected: '« {rest} » inattendu dans « {input} »',
  unexpectedUnit: '« {rest} » inattendu dans « {input} » (unité : {unit})',
  outOfRange: '« {input} » est hors limites',
  other: '{error}',
};

const bounds: Texts = {
  netName: 'les noms de net peuvent contenir des lettres, des chiffres et _ + - . / (48 caractères max.)',
  chooseOne: 'choisissez parmi : {options}',
  required: 'valeur obligatoire',
  greaterThan: 'doit valoir plus de {min}',
  atLeast: 'doit valoir au moins {min}',
  atMost: 'doit valoir au plus {max}',
};

const check: Texts = { ...parse, ...bounds };

const run: Texts = {
  ...parse,
  required: bounds.required!,
  greaterThan: bounds.greaterThan!,
  atLeast: bounds.atLeast!,
  atMost: bounds.atMost!,
  notOption: '« {value} » n’est pas une option valide',
  ledColor: 'couleur de LED inconnue « {value} »',
};

/** The problem on its own (properties panel). */
const bare: Texts = {
  ...variants('', parse, cap),
  netName: cap(bounds.netName!),
  chooseOne: cap(bounds.chooseOne!),
  required: '{label} est obligatoire',
  greaterThan: '{label} doit valoir plus de {min}',
  atLeast: '{label} doit valoir au moins {min}',
  atMost: '{label} doit valoir au plus {max}',
};

const analysisFields: Texts = {
  sweepStart: 'Début du balayage',
  sweepStop: 'Fin du balayage',
  sweepStep: 'Pas du balayage',
  stopTime: 'Temps d’arrêt',
  timeStep: 'Pas de temps',
  startTime: 'Temps de départ',
};

const interfaceFields: Texts = {
  vdd: 'tension du niveau haut',
  outputResistance: 'résistance de sortie',
  edgeTime: 'temps de front',
};

const items: ItemLabels = {
  pad: 'la pastille {#Pad}',
  track: 'la piste ({#Net})',
  trackNoNet: 'la piste',
  via: 'le via ({#Net})',
  viaNoNet: 'le via',
  hole: 'le trou ({#Net})',
  holeNoNet: 'le trou',
};

/** Adds the net after an item unless its label already shows it. */
const withNet = (item: string, net: string) => (item.includes(net) ? item : `${item} (${net})`);

export const diag: Translation<typeof en> = {
  UNKNOWN_COMPONENT: '{ref} : type de composant inconnu « {type} »',
  PIN_GEOMETRY_MISMATCH: '{ref} : les positions de broches enregistrées ne correspondent pas au symbole',
  INVALID_PARAMETER: {
    ...variants('', check, (text) => `{ref} : {label} : ${text}`),
    ...variants('sim.', run, (text) => `{ref} : {label} : ${text}`),
  },
  UNCONNECTED_PIN: {
    port: '{name} {ref} n’est pas connecté',
    pin: 'La broche {pin} n’est pas connectée',
    namedPin: 'La broche {pin} ({pinName}) n’est pas connectée',
  },
  UNUSED_JUNCTION: 'La jonction ne se trouve pas sur au moins deux fils',
  PROBE_UNCONNECTED: {
    voltage: 'La sonde {probe} n’est ni sur un fil ni sur une broche',
    current: 'La sonde de courant {probe} doit être placée sur une broche de composant',
  },
  DUPLICATE_REFERENCE: {
    default: plural({ one: 'Référence en double {ref} ({count} composant)', other: 'Référence en double {ref} ({count} composants)' }),
    digital: 'Deux composants numériques s’appellent {name}',
  },
  DANGLING_WIRE: 'L’extrémité du fil n’est connectée à rien',
  NET_NAME_CONFLICT: plural({ one: 'Le net {net} porte aussi l’étiquette {names}', other: 'Le net {net} porte aussi les étiquettes {names}' }),
  SINGLE_PIN_NET: 'Le net {net} ne relie qu’une seule broche ({pin})',

  UNSUPPORTED_COMPONENT: '{ref} ({name}) n’a pas de modèle de simulation',
  NOT_SIMULATED: '{ref} ({name}) est un composant importé sans modèle de simulation : il est laissé de côté par la simulation',
  DUPLICATE_ELEMENT: {
    shared: '{ref} et {other} donnent le même nom d’élément SPICE « {element} » (les références doivent différer sans tenir compte de la casse)',
    invalid: '{ref} : « {element} » n’est pas un nom d’élément SPICE valide',
  },
  MODEL_CONFLICT: 'Deux modèles différents s’appellent {model}',
  MCU_ANALOG: plural({
    one: '{pins} pilote des composants analogiques. Les broches pilotées par le micrologiciel ne peuvent pas encore alimenter une analyse analogique : exécutez plutôt le micrologiciel en direct — les composants analogiques le suivent alors par points de fonctionnement DC.',
    other:
      '{pins} pilotent des composants analogiques. Les broches pilotées par le micrologiciel ne peuvent pas encore alimenter une analyse analogique : exécutez plutôt le micrologiciel en direct — les composants analogiques le suivent alors par points de fonctionnement DC.',
  }),
  EMPTY_CIRCUIT: {
    default: 'Le schéma ne contient aucun composant simulable',
    digitalOnly: 'Ce circuit est uniquement numérique : choisissez la simulation logique (les analyses analogiques nécessitent des composants analogiques)',
  },
  MISSING_GROUND: {
    default: 'Aucune référence de masse : placez un symbole de masse et reliez-le au circuit',
    unconnected: 'Le symbole de masse n’est relié à aucun composant simulé',
  },
  FLOATING_NODE: 'Nœud flottant : le net {net} ne relie qu’une seule borne ({pins})',
  VOLTAGE_LOOP: '{ref} ferme une boucle de sources de tension et/ou d’inductances (circuit singulier)',
  NO_DC_PATH: {
    default:
      'Le net {net} n’a pas de chemin DC vers la masse (seuls des condensateurs ou des sources de courant le relient). Ajoutez un chemin vers la masse ou utilisez les conditions initiales en analyse transitoire',
    initialConditions: 'Le net {net} n’a pas de chemin DC vers la masse (seuls des condensateurs ou des sources de courant le relient)',
  },
  TOO_LARGE: plural({ one: 'Le circuit compte {count} élément SPICE (limite {limit})', other: 'Le circuit compte {count} éléments SPICE (limite {limit})' }),
  INVALID_ANALYSIS: {
    ...crossVariants('', analysisFields, parse, (field, text) => `${field} : ${text}`),
    ...crossVariants('interface.', interfaceFields, { ...parse, positive: 'doit valoir plus de 0' }, (field, text) => `Interface numérique : ${field} : ${text}`),
    'stopTime.positive': 'Temps d’arrêt : doit être supérieur à zéro',
    logicInNgspice: 'La simulation logique s’exécute dans le simulateur logique, pas dans ngspice',
    sweepSource: 'La source du balayage DC « {source} » n’est pas une source de tension ou de courant de ce circuit',
    sweepSourceMissing: 'Choisissez une source à balayer pour le balayage DC',
    sweepDirection: 'Le pas du balayage doit être non nul et aller du début vers la fin',
    sweepPoints: plural({ one: 'Le balayage DC compte {count} point (limite {limit}) ; augmentez le pas', other: 'Le balayage DC compte {count} points (limite {limit}) ; augmentez le pas' }),
    tranPositive: 'Le temps d’arrêt et le pas de temps doivent être supérieurs à zéro',
    tranStart: 'Le temps de départ doit être compris entre 0 et le temps d’arrêt',
    tranPoints: plural({
      one: 'L’analyse transitoire produirait {count} point (limite {limit}) ; augmentez le pas de temps',
      other: 'L’analyse transitoire produirait {count} points (limite {limit}) ; augmentez le pas de temps',
    }),
    liveLevels: 'Les niveaux d’interface en direct ne peuvent être résolus qu’en point de fonctionnement DC',
  },
  BRIDGE_LEVEL_UNKNOWN: 'Le net {net} n’est pas une interface numérique → analogique de ce circuit',
  BRIDGE_LEVEL_MISSING: 'Aucun niveau logique fourni pour le net {net}',

  SUPPLY_SHORT: plural({ other: 'Le net {net} relie {pins} à une alimentation de niveau différent : c’est un court-circuit' }),
  ANALOG_TO_DIGITAL: plural({
    one: 'L’entrée {inputs} lit le net {net}, piloté uniquement par des composants analogiques. Les interfaces analogique → numérique ne sont pas encore prises en charge ; pilotez l’entrée avec un composant logique.',
    other:
      'Les entrées {inputs} lisent le net {net}, piloté uniquement par des composants analogiques. Les interfaces analogique → numérique ne sont pas encore prises en charge ; pilotez les entrées avec un composant logique.',
  }),
  UNDRIVEN_INPUT: plural({ one: 'L’entrée {inputs} n’est pas pilotée et lira X', other: 'Les entrées {inputs} ne sont pas pilotées et liront X' }),
  MULTIPLE_DRIVERS: {
    default: plural({ other: 'Le net {net} est piloté par {drivers} ; des sorties en désaccord donnent X' }),
    supply: plural({ other: 'Le net {net} est piloté par {drivers} et par une alimentation ; des sorties en désaccord donnent X' }),
  },
  CLOCK_NEEDS_TRAN: 'Des générateurs d’horloge pilotent ici des composants analogiques : utilisez une analyse transitoire (un point de fonctionnement exige un circuit qui se stabilise)',
  DIGITAL_OSCILLATION: 'Simulation logique arrêtée : la boucle combinatoire ne se stabilise pas : plus de {limit} mises à jour à délai nul à t = {time}',
  DIGITAL_EVENT_LIMIT: 'Simulation logique arrêtée : budget de {limit} événements dépassé à t = {time} (oscillation incontrôlée ou horloge très rapide)',
  DIGITAL_NOT_STATIC: 'Le circuit numérique ne cesse de changer : il n’a pas de point de fonctionnement DC ; utilisez une analyse transitoire',
  BRIDGE_UNKNOWN: {
    default: 'La sortie numérique sur le net {net} vaut {value} à t = {time}, ce qui ne correspond à aucune tension définie (définissez un état à la mise sous tension ou une remise à zéro)',
    static: 'La sortie numérique sur le net {net} se stabilise à {value}, ce qui ne correspond à aucune tension définie',
  },
  BRIDGE_TOO_BUSY: 'Le net {net} commute trop souvent pour être transmis à la simulation analogique (raccourcissez l’analyse ou ralentissez l’horloge)',
  OSCILLATION: 'La boucle combinatoire ne se stabilise pas : plus de {limit} mises à jour à délai nul à t = {time}',
  EVENT_LIMIT: 'Budget de {limit} événements dépassé à t = {time} (oscillation incontrôlée ou horloge très rapide)',
  PARAMETER_VALUE: bare,

  BOARD_OUTLINE: 'Le contour de carte n’est pas une forme fermée valide',
  MISSING_FOOTPRINT: '{ref} : l’empreinte « {footprint} » n’est pas dans la bibliothèque',
  OUTSIDE_BOARD: '{ref} n’est pas entièrement sur la carte',
  COURTYARD_OVERLAP: 'Les zones d’encombrement de {a} et {b} se chevauchent',
  TRACK_WIDTH: 'Largeur de piste {width} inférieure au minimum {min}',
  VIA_DIAMETER: 'Diamètre de via {diameter} inférieur à {min}',
  VIA_DRILL: 'Perçage de via {drill} inférieur à {min}',
  ANNULAR_RING: 'Couronne de via {ring} inférieure à {min}',
  CLEARANCE: {
    ...pairVariants('touch', items, (a, b) => `${cap(a)} et ${b} se touchent, mais l’un des deux n’a pas de net`),
    ...pairVariants('gap', items, (a, b) => `Isolement de {gap} entre ${a} et ${b}, inférieur à {min}`),
  },
  SHORT: {
    ...pairVariants('items', items, (a, b) => `Court-circuit : ${withNet(a, '{aNet}')} touche ${withNet(b, '{bNet}')}`),
    nets: 'Le cuivre relie les nets {nets}',
  },
  HOLE_CLEARANCE: 'Trous espacés de {gap} (minimum {min})',
  COPPER_OUTSIDE: {
    ...itemVariants(items, (item) => `${cap(item)} dépasse de la carte`),
    drill: 'Un trou percé est hors de la carte',
  },
  EDGE_CLEARANCE: itemVariants(items, (item) => `${cap(item)} est à {gap} du bord de carte (minimum {min})`),
  UNROUTED: plural({ one: 'Net {net} : {count} connexion non routée', other: 'Net {net} : {count} connexions non routées' }),
  DANGLING_TRACK: {
    default: 'Extrémité de piste non connectée ({net})',
    noNet: 'Extrémité de piste non connectée (sans net)',
  },
  SILK_OVER_PAD: 'La sérigraphie chevauche la pastille {pad}',
};
