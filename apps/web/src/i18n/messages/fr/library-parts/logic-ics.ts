import type { logicIcs as en } from '../../en/library-parts/logic-ics';
import type { Translation } from '../../types';

export const logicIcs: Translation<typeof en> = {
  decoder_74hc138: {
    name: 'Décodeur 3 vers 8 74HC138',
    description:
      'Décodeur/démultiplexeur 3 vers 8 lignes (74HC138). Lorsqu’il est validé (E1 et E2 à l’état bas, E3 à l’état haut), la sortie Y0–Y7 sélectionnée par A2 A1 A0 passe à l’état bas et les autres restent à l’état haut ; sinon, toutes les sorties sont à l’état haut. Les sorties ainsi que E1 et E2 sont actives à l’état bas ; si les entrées de validation ne sont pas connectées, le circuit est validé. Délai typique à 5 V (TI CD74HC138, 15 pF) : 13 ns de l’adresse à la sortie ; les validations sont modélisées avec le même délai.',
    logicModel: 'Modèle à 4 états au niveau des portes : tampons et inverseurs d’entrée (4 ns) suivis de huit portes NAND à 6 entrées (9 ns)',
  },
  bcd_decoder_74hc4511: {
    name: 'Décodeur BCD 7 segments 74HC4511',
    description:
      'Verrou/décodeur/pilote BCD vers 7 segments (74HC4511). Les sorties de segments a–g sont actives à l’état haut, pour un afficheur à cathode commune (reliez-les directement à l’afficheur 7 segments). D0 est le bit de poids faible ; les codes 10 à 15 éteignent l’afficheur, et 6 et 9 s’affichent sans queue. LT à l’état bas allume tous les segments, BI à l’état bas éteint l’afficheur, et LE à l’état haut conserve le chiffre présent au moment où LE est passée à l’état haut. Si LE n’est pas connectée, le verrou est transparent ; si BI et LT ne sont pas connectées, elles sont inactives. Délais typiques à 5 V (TI CD74HC4511, 15 pF) : données 25 ns, LE 23 ns, BI 18 ns, LT 13 ns.',
    logicModel: 'Modèle à 4 états au niveau des portes : tampons d’entrée, quatre verrous transparents (inconnus jusqu’au premier chargement), un décodeur BCD par mintermes, et portes d’extinction et de test des segments',
  },
  shift_register_74hc595: {
    name: 'Registre à décalage 74HC595',
    description:
      "Registre à décalage 8 bits à entrée série avec verrous de sortie (74HC595). Chaque front montant de SRCLK fait entrer SER dans le premier étage (QH' est le dernier étage, pour chaîner le 595 suivant) ; un front montant de RCLK copie le registre à décalage dans les verrous, qui pilotent QA–QH tant que OE est à l’état bas (haute impédance quand OE est à l’état haut). SRCLR à l’état bas remet à zéro le registre à décalage. Si SRCLR n’est pas connectée, elle est inactive ; si OE n’est pas connectée, les sorties sont validées. Délais typiques (TI SN74HC595, 4.5 V, 50 pF) : SRCLK vers QH' 17 ns, RCLK vers QA–QH 17 ns, OE vers les sorties 15 ns.",
    logicModel: 'Modèle à 4 états : 8 bascules de décalage (front montant de SRCLK, remise à zéro asynchrone), 8 bascules de mémorisation (front montant de RCLK) et 8 tampons de sortie trois états',
    params: {
      initial: { label: 'État à la mise sous tension', description: 'Contenu du registre à décalage et des verrous de sortie à la mise sous tension.' },
    },
    options: {
      initial: { '0': '0 (remis à zéro)', X: 'Inconnu (X) jusqu’au décalage de nouvelles données ou à la remise à zéro' },
    },
  },
  adder_74hc283: {
    name: 'Additionneur 4 bits 74HC283',
    description:
      'Additionneur binaire complet 4 bits à retenue anticipée (74HC283) : Σ1–Σ4, avec la retenue de sortie C4, vaut A + B + C0, où A1, B1 et Σ1 sont les bits de poids faible. Pour chaîner des additionneurs, reliez C4 à l’entrée C0 du suivant. Si C0 n’est pas connectée, elle vaut 0. Délais typiques à 5 V (TI CD74HC283, 15 pF) : C0 vers Σ 13–19 ns, A/B vers Σ 18 ns, vers C4 16 ns.',
    logicModel: 'Modèle à 4 états au niveau des portes : portes de propagation (XOR) et de génération (AND), retenue anticipée à deux niveaux et portes XOR de somme',
  },
  mux_74hc157: {
    name: 'Multiplexeur quadruple à 2 entrées 74HC157',
    description:
      'Multiplexeur quadruple à 2 entrées avec sélection et validation communes (74HC157) : chaque sortie nY suit nI0 quand S est à l’état bas et nI1 quand S est à l’état haut. E est active à l’état bas : E à l’état haut force toutes les sorties à l’état bas, et une entrée E non connectée valide le circuit. Délais typiques à 5 V (TI CD74HC157, 15 pF) : données 10 ns, E 11 ns, S 12 ns.',
    logicModel: 'Modèle à 4 états au niveau des portes : inverseurs de sélection et de validation (2 ns, 1 ns), portes AND (4 ns) et portes OR (6 ns)',
  },
};
