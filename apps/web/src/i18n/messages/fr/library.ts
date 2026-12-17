import { analogIcs } from './library-parts/analog-ics';
import { devices } from './library-parts/devices';
import { logicIcs } from './library-parts/logic-ics';
import type { library as en } from '../en/library';
import type { Translation } from '../types';

const delay = { label: 'Délai de propagation', description: 'Délai inertiel : les impulsions d’entrée plus courtes sont filtrées.' };
const colors = { red: 'Rouge', green: 'Vert', yellow: 'Jaune', blue: 'Bleu' };
const powerUp = { '0': '0 (remis à zéro)', '1': '1 (mis à un)', X: 'Inconnu (X) jusqu’au premier front d’horloge ou à la remise à zéro' };
const connector = 'Seulement un point de connexion en simulation : ajoutez une source pour alimenter le circuit.';

export const library: Translation<typeof en> = {
  categories: {
    passive: 'Passifs',
    sources: 'Sources',
    semiconductors: 'Semi-conducteurs',
    'analog-ics': 'Circuits intégrés analogiques',
    control: 'Interrupteurs',
    connectors: 'Connecteurs',
    logic: 'Portes logiques',
    'logic-ics': 'Circuits intégrés logiques',
    sequential: 'Bascules et compteurs',
    'digital-io': 'E/S numériques',
    microcontrollers: 'Microcontrôleurs',
    'power-symbols': 'Alimentation et masse',
    imported: 'Composants importés',
  },
  components: {
    resistor: {
      name: 'Résistance',
      description: 'Résistance linéaire idéale.',
      simulationModel: 'Élément SPICE R',
      params: {
        resistance: { label: 'Résistance' },
        tolerance: { label: 'Tolérance' },
      },
    },
    potentiometer: {
      name: 'Potentiomètre',
      description: 'Résistance variable à trois bornes. Position du curseur 0 = côté broche 1, 1 = côté broche 2.',
      simulationModel: 'Deux éléments SPICE R séparés au curseur (1 mΩ minimum chacun)',
      params: {
        resistance: { label: 'Résistance totale' },
        position: { label: 'Position du curseur (0–1)' },
      },
    },
    capacitor: {
      name: 'Condensateur',
      description: 'Condensateur idéal non polarisé.',
      simulationModel: 'Élément SPICE C',
      params: {
        capacitance: { label: 'Capacité' },
        ic: { label: 'Tension initiale', description: 'Utilisée par l’analyse transitoire lorsque « Utiliser les conditions initiales » est activé.' },
      },
    },
    capacitor_polarized: {
      name: 'Condensateur polarisé',
      description: 'Condensateur électrolytique ou au tantale. La broche 1 est le pôle positif. Modélisé comme un condensateur idéal (sans effet de polarité).',
      simulationModel: 'Élément SPICE C',
      params: {
        capacitance: { label: 'Capacité' },
        ic: { label: 'Tension initiale', description: 'Utilisée par l’analyse transitoire lorsque « Utiliser les conditions initiales » est activé.' },
      },
    },
    inductor: {
      name: 'Inductance',
      description: 'Inductance idéale.',
      simulationModel: 'Élément SPICE L',
      params: {
        inductance: { label: 'Inductance' },
        ic: { label: 'Courant initial' },
      },
    },
    dc_voltage_source: {
      name: 'Source de tension DC',
      description: 'Source de tension DC idéale. La broche 1 (+) est le pôle positif.',
      simulationModel: 'Élément SPICE V (DC)',
      params: {
        voltage: { label: 'Tension' },
      },
    },
    battery: {
      name: 'Pile',
      description: 'Source de tension DC avec résistance interne en série. La broche 1 (+) est le pôle positif.',
      simulationModel: 'Élément SPICE V en série avec un élément R',
      params: {
        voltage: { label: 'Tension' },
        resistance: { label: 'Résistance interne' },
      },
    },
    sine_voltage_source: {
      name: 'Source de tension sinusoïdale',
      description: 'Source de tension sinusoïdale : V(t) = offset + amplitude·sin(2π·f·(t−delay) + phase). La valeur DC est égale à l’offset.',
      simulationModel: 'Élément SPICE V avec forme d’onde SIN()',
      params: {
        amplitude: { label: 'Amplitude' },
        frequency: { label: 'Fréquence' },
        offset: { label: 'Offset DC' },
        delay: { label: 'Retard' },
        damping: { label: 'Facteur d’amortissement' },
        phase: { label: 'Phase' },
        acMagnitude: { label: 'Amplitude AC', description: 'Amplitude petit signal pour l’analyse AC (prévue).' },
      },
    },
    pulse_voltage_source: {
      name: 'Source de tension impulsionnelle',
      description: 'Source d’impulsions ou de signal carré périodique. La valeur DC est égale au niveau initial.',
      simulationModel: 'Élément SPICE V avec forme d’onde PULSE()',
      params: {
        v1: { label: 'Niveau initial' },
        v2: { label: 'Niveau de l’impulsion' },
        delay: { label: 'Retard' },
        rise: { label: 'Temps de montée' },
        fall: { label: 'Temps de descente' },
        width: { label: 'Largeur d’impulsion' },
        period: { label: 'Période' },
      },
    },
    dc_current_source: {
      name: 'Source de courant DC',
      description: 'Source de courant DC idéale. La flèche indique le sens conventionnel du courant : il sort de la source par la broche 1.',
      simulationModel: 'Élément SPICE I (DC)',
      params: {
        current: { label: 'Courant' },
      },
    },
    diode: {
      name: 'Diode',
      description: 'Diode silicium générique petit signal (≈0.7 V à 10 mA).',
      simulationModel: 'Élément SPICE D, modèle silicium générique',
      params: {
        model: { label: 'Modèle' },
      },
      options: {
        model: { generic: 'Silicium générique' },
      },
    },
    zener: {
      name: 'Diode Zener',
      description: 'Diode Zener à tension de claquage réglable (modèle générique).',
      simulationModel: 'Élément SPICE D avec BV réglé sur la tension Zener',
      params: {
        breakdown: { label: 'Tension Zener' },
      },
    },
    led: {
      name: 'Diode électroluminescente (LED)',
      description: 'Diode électroluminescente (modèle générique par couleur). S’allume lorsque le courant direct simulé dépasse 0.5 mA.',
      simulationModel: 'Élément SPICE D, modèle de LED générique pour la couleur choisie',
      params: {
        color: { label: 'Couleur' },
      },
      options: {
        color: { red: 'Rouge (Vf ≈ 1.9 V à 10 mA)', yellow: 'Jaune (Vf ≈ 2.0 V à 10 mA)', green: 'Vert (Vf ≈ 2.1 V à 10 mA)', blue: 'Bleu (Vf ≈ 3.0 V à 10 mA)', white: 'Blanc (Vf ≈ 3.1 V à 10 mA)' },
      },
    },
    npn: {
      name: 'Transistor NPN',
      description: 'Transistor bipolaire NPN générique petit signal (Gummel–Poon).',
      simulationModel: 'Élément SPICE Q, modèle NPN générique',
      params: {
        beta: { label: 'Gain en courant (BF)' },
      },
    },
    pnp: {
      name: 'Transistor PNP',
      description: 'Transistor bipolaire PNP générique petit signal (Gummel–Poon).',
      simulationModel: 'Élément SPICE Q, modèle PNP générique',
      params: {
        beta: { label: 'Gain en courant (BF)' },
      },
    },
    switch_spst: {
      name: 'Interrupteur (SPST)',
      description: 'Interrupteur unipolaire à une direction. Modélisé comme une résistance : résistance passante lorsqu’il est fermé, résistance bloquée lorsqu’il est ouvert. Changez l’état et relancez la simulation.',
      simulationModel: 'Élément SPICE R (Ron fermé, Roff ouvert)',
      params: {
        state: { label: 'État' },
        ron: { label: 'Résistance fermé' },
        roff: { label: 'Résistance ouvert' },
      },
      options: {
        state: { open: 'Ouvert', closed: 'Fermé' },
      },
    },
    connector_1x02: {
      name: 'Connecteur 1×2',
      description: `Connecteur 2 broches (barrette ou bornier). ${connector}`,
      simulationModel: 'Connexion seule (aucun élément électrique)',
    },
    connector_1x03: {
      name: 'Connecteur 1×3',
      description: `Connecteur 3 broches (barrette). ${connector}`,
      simulationModel: 'Connexion seule (aucun élément électrique)',
    },
    connector_1x04: {
      name: 'Connecteur 1×4',
      description: `Connecteur 4 broches (barrette). ${connector}`,
      simulationModel: 'Connexion seule (aucun élément électrique)',
    },
    ground: {
      name: 'Masse',
      description: 'Masse du circuit (référence 0 V, nœud SPICE 0). Tout circuit simulé en a besoin.',
    },
    power_port: {
      name: 'Port d’alimentation',
      description: 'Nomme un net d’alimentation global (p. ex. VCC, +5V). Il ne fournit pas de tension : reliez une source au net.',
      params: {
        net: { label: 'Nom du net' },
      },
    },
    and_gate: {
      name: 'Porte ET',
      description: 'Porte ET à deux entrées.',
      logicModel: 'ET à 4 états avec délai inertiel',
      params: { delay },
    },
    nand_gate: {
      name: 'Porte NON-ET',
      description: 'Porte NON-ET à deux entrées.',
      logicModel: 'NON-ET à 4 états avec délai inertiel',
      params: { delay },
    },
    or_gate: {
      name: 'Porte OU',
      description: 'Porte OU à deux entrées.',
      logicModel: 'OU à 4 états avec délai inertiel',
      params: { delay },
    },
    nor_gate: {
      name: 'Porte NON-OU',
      description: 'Porte NON-OU à deux entrées.',
      logicModel: 'NON-OU à 4 états avec délai inertiel',
      params: { delay },
    },
    xor_gate: {
      name: 'Porte OU exclusif',
      description: 'Porte OU exclusif à deux entrées.',
      logicModel: 'OU exclusif à 4 états avec délai inertiel',
      params: { delay },
    },
    xnor_gate: {
      name: 'Porte NON-OU exclusif',
      description: 'Porte NON-OU exclusif à deux entrées.',
      logicModel: 'NON-OU exclusif à 4 états avec délai inertiel',
      params: { delay },
    },
    not_gate: {
      name: 'Porte NON (inverseur)',
      description: 'Inverseur logique.',
      logicModel: 'Inverseur à 4 états avec délai inertiel',
      params: { delay },
    },
    buffer_gate: {
      name: 'Tampon',
      description: 'Tampon logique non inverseur.',
      logicModel: 'Tampon à 4 états avec délai inertiel',
      params: { delay },
    },
    tristate_buffer: {
      name: 'Tampon trois états',
      description: 'Tampon avec validation active à l’état haut ; la sortie est en haute impédance (Z) lorsqu’il est désactivé. Plusieurs peuvent partager un bus.',
      logicModel: 'Tampon trois états à 4 états (Z si désactivé, X si la validation est inconnue)',
      params: { delay },
    },
    d_flipflop: {
      name: 'Bascule D',
      description: 'Bascule D sur front montant avec mise à un et remise à zéro asynchrones actives à l’état bas (comme une moitié de 74HC74). Les entrées PRE/CLR non connectées sont inactives.',
      logicModel: 'Bascule D à 4 états, front montant, PRE/CLR asynchrones',
      params: {
        delay,
        initial: { label: 'État à la mise sous tension' },
      },
      options: {
        initial: powerUp,
      },
    },
    jk_flipflop: {
      name: 'Bascule JK',
      description: 'Bascule JK sur front montant (00 maintien, 01 remise à zéro, 10 mise à un, 11 basculement) avec mise à un et remise à zéro asynchrones actives à l’état bas.',
      logicModel: 'Bascule JK à 4 états, front montant, PRE/CLR asynchrones',
      params: {
        delay,
        initial: { label: 'État à la mise sous tension' },
      },
      options: {
        initial: powerUp,
      },
    },
    counter_4bit: {
      name: 'Compteur 4 bits',
      description: 'Compteur binaire synchrone 4 bits : compte sur les fronts montants de CLK tant que EN est à l’état haut ; remise à zéro asynchrone active à l’état bas ; TC est à l’état haut quand le compte vaut 15. Si EN n’est pas connectée, le compteur compte ; si CLR n’est pas connectée, elle est inactive.',
      logicModel: 'Compteur synchrone 4 bits à 4 états',
      params: {
        delay,
        initial: { label: 'État à la mise sous tension' },
      },
      options: {
        initial: { '0': '0', X: 'Inconnu (X) jusqu’à la remise à zéro' },
      },
    },
    clock_source: {
      name: 'Générateur d’horloge',
      description: 'Horloge numérique : à l’état bas jusqu’au délai de démarrage, puis à l’état haut pendant rapport cyclique × période et à l’état bas le reste de chaque période.',
      logicModel: 'Horloge numérique idéale',
      params: {
        frequency: { label: 'Fréquence' },
        duty: { label: 'Rapport cyclique (0–1)' },
        delay: { label: 'Délai de démarrage' },
      },
    },
    logic_switch: {
      name: 'Interrupteur logique',
      description: 'Interrupteur à bascule qui impose un 0 ou un 1 franc. Cliquez dessus pendant une simulation logique en direct pour le basculer.',
      logicModel: 'Source logique interactive',
      params: {
        state: { label: 'État' },
      },
      options: {
        state: { '0': '0 (bas)', '1': '1 (haut)' },
      },
    },
    logic_button: {
      name: 'Bouton-poussoir (logique)',
      description: 'Bouton momentané : fournit le niveau au repos, et le niveau opposé tant que vous le maintenez enfoncé pendant une simulation logique en direct. « Ouvert » en fait un bouton vers la masse, flottant au repos — utilisez-le avec un pull-up (une broche INPUT_PULLUP de microcontrôleur ou un composant pull-up).',
      logicModel: 'Source logique momentanée interactive',
      params: {
        released: { label: 'Niveau au repos' },
      },
      options: {
        released: { '0': '0 (appuyé = 1)', '1': '1 (appuyé = 0)', Z: 'Ouvert (appuyé = 0, vers la masse)' },
      },
    },
    logic_high: {
      name: 'Niveau logique HAUT',
      description: 'Force un net au 1 logique.',
      logicModel: 'Niveau logique constant',
    },
    logic_low: {
      name: 'Niveau logique BAS',
      description: 'Force un net au 0 logique.',
      logicModel: 'Niveau logique constant',
    },
    pull_up: {
      name: 'Résistance de tirage haut (pull-up, logique)',
      description: 'Tire faiblement un net vers l’état haut ; toute sortie active l’emporte. Maintient les bus libérés et les entrées ouvertes à un niveau défini.',
      logicModel: 'Pilote logique faible (résistif)',
    },
    pull_down: {
      name: 'Résistance de tirage bas (pull-down, logique)',
      description: 'Tire faiblement un net vers l’état bas ; toute sortie active l’emporte. Maintient les bus libérés et les entrées ouvertes à un niveau défini.',
      logicModel: 'Pilote logique faible (résistif)',
    },
    logic_indicator: {
      name: 'Indicateur logique',
      description: 'S’allume quand son entrée vaut 1 pendant la simulation logique (une sonde logique idéale : elle ne consomme aucun courant). Affiche X en rouge et Z en creux.',
      logicModel: 'Sonde logique (entrée seule)',
      params: {
        color: { label: 'Couleur' },
      },
      options: {
        color: colors,
      },
    },
    seven_segment: {
      name: 'Afficheur 7 segments',
      description: 'Afficheur 7 segments au niveau logique : un segment s’allume quand son entrée vaut 1 (idéal, ne consomme aucun courant).',
      logicModel: 'Afficheur logique (entrées seules)',
      params: {
        color: { label: 'Couleur' },
      },
      options: {
        color: colors,
      },
    },
    arduino_uno: {
      name: 'Arduino Uno (ATmega328P)',
      description: 'Carte Arduino Uno R3. Son ATmega328P exécute votre micrologiciel (croquis Arduino ou C AVR, compilé par la vraie chaîne d’outils) dans un émulateur AVR, et pilote et lit le circuit par D0–D13 et A0–A5. La LED L de la carte suit D13.',
      simulationModel: 'Alimentations de la carte : sources idéales 5 V et 3.3 V référencées à GND (les broches GPIO sont simulées par l’émulateur AVR)',
      logicModel: 'ATmega328P exécutant son micrologiciel dans l’émulateur AVR (avr8js) ; alimentations idéales',
      params: {
        ledColor: { label: 'Couleur de la LED L' },
      },
      options: {
        ledColor: colors,
      },
    },
    ...analogIcs,
    ...devices,
    ...logicIcs,
  },
  examples: {
    blank: { name: 'Projet vierge', description: 'Une feuille de schéma vide.' },
    'dc-resistor': {
      name: 'Exemple A — 5 V aux bornes de 1 kΩ',
      description: 'Une source DC de 5 V alimente une résistance de 1 kΩ. Lancez l’analyse du point de fonctionnement.',
      expected: 'V(R1) = 5 V, I(R1) = 5 mA, P(R1) = 25 mW',
    },
    'rc-charging': {
      name: 'Exemple B — Charge RC',
      description: 'Un échelon de 0 à 5 V charge un condensateur de 1 µF à travers 1 kΩ (τ = 1 ms). Lancez l’analyse transitoire.',
      expected: 'V(C1) atteint 63.2 % de 5 V (3.16 V) à t = τ = 1 ms et 99.3 % à 5 ms',
    },
    'voltage-divider': {
      name: 'Exemple C — Pont diviseur de tension',
      description: 'Deux résistances égales de 10 kΩ divisent 10 V. Lancez l’analyse du point de fonctionnement.',
      expected: 'V(VMID) = 5 V, I = 0.5 mA',
    },
    'led-current': {
      name: 'LED avec résistance de limitation de courant',
      description: '5 V alimentent une LED rouge à travers 220 Ω. Essayez le balayage DC de V1 pour voir le coude de la diode.',
      expected: 'I(D1) ≈ 14 mA, V(D1) ≈ 1.9 V ; la LED est dessinée allumée',
    },
    'and-gate-led': {
      name: 'Exemple D — Table de vérité d’une porte ET',
      description: 'Deux interrupteurs logiques pilotent une porte ET. La sortie allume un indicateur logique et, par l’interface numérique → analogique, une vraie LED avec une résistance de 330 Ω. Lancez la simulation logique (le mode en direct permet de cliquer sur les interrupteurs), ou le point de fonctionnement pour voir le courant de la LED calculé par ngspice.',
      expected: 'La sortie et la LED ne sont allumées que pour A = 1, B = 1 (LED ≈ 8 mA depuis 5 V à travers 50 Ω + 330 Ω)',
    },
    'arduino-blink': {
      name: 'Exemple F — LED clignotante sur ATmega328P',
      description: 'Un Arduino Uno exécute le croquis Blink : D13 pilote une résistance de 220 Ω et une LED rouge. Ouvrez l’onglet Micrologiciel et cliquez sur Lancer : le croquis est compilé par la vraie chaîne d’outils Arduino et exécuté par l’émulateur ATmega328P ; la LED L de la carte et la LED externe suivent D13, et le moniteur série affiche la sortie du croquis.',
      expected: 'D13 bascule toutes les 500 ms (delay() sur Timer0) ; à l’état haut, la LED conduit ≈ 11 mA (point de fonctionnement ngspice, 5 V derrière 50 Ω + 220 Ω) ; la liaison série affiche « Blink started »',
    },
    'traffic-lights': {
      name: 'Exemple G — Feux d’un carrefour à quatre voies',
      description: 'Un Arduino Uno gère les feux d’un carrefour à quatre voies : chaque rue a une LED rouge, une jaune et une verte avec une résistance de 220 Ω, sur D2–D13. Nord–Sud et Est–Ouest passent à tour de rôle (vert 5 s, jaune 2 s, puis 1 s tout rouge). Ouvrez l’onglet Micrologiciel et cliquez sur Lancer : le croquis est compilé et exécuté par l’émulateur ATmega328P, les LED le suivent et le moniteur série nomme chaque phase.',
      expected: 'Nord–Sud vert et Est–Ouest rouge pendant 5 s, Nord–Sud jaune pendant 2 s, tout rouge pendant 1 s, puis la même chose pour Est–Ouest (cycle de 16 s) ; chaque LED allumée conduit ≈ 11 mA (5 V derrière 50 Ω + 220 Ω) ; la liaison série affiche « Traffic lights started » et chaque phase',
    },
    'binary-counter': {
      name: 'Compteur binaire (horloge + compteur)',
      description: 'Une horloge de 2 Hz pilote un compteur 4 bits dont les sorties allument quatre indicateurs. Démarrez la simulation logique en direct pour le voir compter, ou lancez-la et lisez le chronogramme.',
      expected: 'Q0 bascule toutes les 0.5 s, Q1 toutes les 1 s, Q2 toutes les 2 s, Q3 toutes les 4 s',
    },
    'led-pcb': {
      name: 'Exemple E — Circuit imprimé de LED',
      description: 'Entrée d’alimentation J1, R1 de 330 Ω et LED D1 placées et routées sur une carte double couche de 30 × 20 mm. Ouvrez l’onglet PCB et lancez le DRC.',
      expected: 'DRC : 0 erreur, 0 connexion non routée ; le schéma se simule avec V1 (courant de LED ≈ 9 mA)',
    },
  },
  /** Model source notes (metadata.modelSource), keyed by the library's English text. */
  modelSources: {
    'None: an imported part has no simulation model': 'Aucun : un composant importé n’a pas de modèle de simulation',
    'Generic approximate model by CircuitForge (not a vendor model)': 'Modèle générique approché de CircuitForge (pas un modèle de fabricant)',
    'ATmega328P instruction-level emulation by avr8js (MIT, Wokwi); firmware compiled with arduino-cli / avr-gcc': 'Émulation de l’ATmega328P au niveau des instructions par avr8js (MIT, Wokwi) ; micrologiciel compilé avec arduino-cli / avr-gcc',
    'CircuitForge 4-state logic model (ideal timing, no setup/hold checks)': 'Modèle logique à 4 états de CircuitForge (temporisation idéale, sans contrôle setup/hold)',
    'Ideal SPICE primitive': 'Primitive SPICE idéale',
    'None: a connector is a connection point': 'Aucun : un connecteur est un point de connexion',
  },
};
