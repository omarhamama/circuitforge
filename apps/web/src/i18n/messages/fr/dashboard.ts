import type { dashboard as en } from '../en/dashboard';
import { plural } from '../types';
import type { Translation } from '../types';

export const dashboard: Translation<typeof en> = {
  header: {
    search: 'Rechercher des projets',
  },
  title: 'Projets',
  subtitle: 'Schémas, simulations et révisions — enregistrés dans votre compte.',
  import: 'Importer',
  newProject: 'Nouveau projet',
  tabs: {
    recent: 'Récents',
    archived: 'Archivés',
  },
  projectCount: plural({ one: '{count} projet', other: '{count} projets' }),
  card: {
    edited: 'Modifié {time}',
    access: {
      editor: 'éditeur',
      viewer: 'lecteur',
      public: 'public',
    },
    publicBadge: 'public',
    actionsFor: 'Actions pour {name}',
  },
  menu: {
    open: 'Ouvrir',
    rename: 'Renommer',
    duplicate: 'Dupliquer',
    exportFile: 'Exporter le fichier',
    archive: 'Archiver',
    restore: 'Restaurer',
    delete: 'Supprimer',
  },
  notices: {
    imported: '« {name} » importé',
    tooLarge: 'Les fichiers de projet sont limités à 5 Mo',
    invalidJson: 'Ce fichier n’est pas un JSON valide',
    requestFailed: 'La requête a échoué',
  },
  empty: {
    noMatch: 'Aucun projet ne correspond à votre recherche',
    noArchived: 'Aucun projet archivé',
    none: 'Aucun projet pour le moment',
    hint: 'Partez d’un exemple — comme une source de 5 V aux bornes d’une résistance de 1 kΩ — et lancez une vraie simulation ngspice.',
  },
  renameDialog: {
    title: 'Renommer le projet',
    name: 'Nom',
  },
  deleteDialog: {
    title: 'Supprimer le projet ?',
    description: '« {name} », ainsi que toutes ses révisions et tous ses résultats de simulation, seront supprimés définitivement.',
    confirm: 'Supprimer définitivement',
  },
  newProjectDialog: {
    title: 'Nouveau projet',
    description: 'Partez d’une feuille vierge ou d’un exemple de circuit vérifié.',
    name: 'Nom',
    untitled: 'Projet sans titre',
    descriptionLabel: 'Description',
    create: 'Créer le projet',
    failed: 'Impossible de créer le projet',
  },
};
