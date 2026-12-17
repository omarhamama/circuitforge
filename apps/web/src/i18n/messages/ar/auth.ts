import type { auth as en } from '../en/auth';
import type { Translation } from '../types';

export const auth: Translation<typeof en> = {
  signInTitle: 'تسجيل الدخول',
  signInSubtitle: 'صمّم الدوائر وحاكِها في متصفحك.',
  registerTitle: 'أنشئ حسابك',
  registerSubtitle: 'مشاريعك خاصة بحسابك افتراضيًا.',
  name: 'الاسم',
  email: 'البريد الإلكتروني',
  password: 'كلمة المرور',
  passwordHint: '10 أحرف على الأقل.',
  signIn: 'تسجيل الدخول',
  createAccount: 'إنشاء الحساب',
  newHere: 'جديد على CircuitForge؟',
  createAnAccount: 'أنشئ حسابًا',
  haveAccount: 'لديك حساب بالفعل؟',
  emailTaken: 'يوجد حساب بهذا البريد الإلكتروني بالفعل',
  invalidEmail: 'أدخل عنوان بريد إلكتروني صالحًا',
  passwordTooShort: 'يجب أن تتكون كلمة المرور من 10 أحرف على الأقل',
  nameRequired: 'أدخل اسمك',
  pageTitleSignIn: 'تسجيل الدخول',
  pageTitleRegister: 'إنشاء حساب',
};
