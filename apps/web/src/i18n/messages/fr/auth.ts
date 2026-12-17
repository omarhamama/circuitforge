import type { auth as en } from '../en/auth';
import type { Translation } from '../types';

export const auth: Translation<typeof en> = {
  signInTitle: 'Connexion',
  signInSubtitle: 'Concevez et simulez des circuits dans votre navigateur.',
  registerTitle: 'Créer votre compte',
  registerSubtitle: 'Par défaut, vos projets sont privés.',
  name: 'Nom',
  email: 'E-mail',
  password: 'Mot de passe',
  passwordHint: 'Au moins 10 caractères.',
  signIn: 'Se connecter',
  createAccount: 'Créer le compte',
  newHere: 'Nouveau sur CircuitForge ?',
  createAnAccount: 'Créer un compte',
  haveAccount: 'Vous avez déjà un compte ?',
  emailTaken: 'Un compte existe déjà avec cette adresse e-mail',
  invalidEmail: 'Saisissez une adresse e-mail valide',
  passwordTooShort: 'Le mot de passe doit comporter au moins 10 caractères',
  nameRequired: 'Saisissez votre nom',
  pageTitleSignIn: 'Connexion',
  pageTitleRegister: 'Créer un compte',
};
