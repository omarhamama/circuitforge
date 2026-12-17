import type { dashboard as en } from '../en/dashboard';
import { plural } from '../types';
import type { Translation } from '../types';

export const dashboard: Translation<typeof en> = {
  header: {
    search: 'البحث في المشاريع',
  },
  title: 'المشاريع',
  subtitle: 'المخططات والمحاكاة والإصدارات — محفوظة في حسابك.',
  import: 'استيراد',
  newProject: 'مشروع جديد',
  tabs: {
    recent: 'الأحدث',
    archived: 'المؤرشفة',
  },
  projectCount: plural({
    zero: 'لا مشاريع',
    one: 'مشروع واحد',
    two: 'مشروعان',
    few: '{count} مشاريع',
    many: '{count} مشروعًا',
    other: '{count} مشروع',
  }),
  card: {
    edited: 'آخر تعديل {time}',
    access: {
      editor: 'محرّر',
      viewer: 'مشاهد',
      public: 'عام',
    },
    publicBadge: 'عام',
    actionsFor: 'إجراءات {name}',
  },
  menu: {
    open: 'فتح',
    rename: 'إعادة التسمية',
    duplicate: 'تكرار',
    exportFile: 'تصدير الملف',
    archive: 'أرشفة',
    restore: 'استعادة',
    delete: 'حذف',
  },
  notices: {
    imported: 'تم استيراد «{name}»',
    tooLarge: 'الحد الأقصى لحجم ملف المشروع 5 MB',
    invalidJson: 'هذا الملف ليس JSON صالحًا',
    requestFailed: 'فشل الطلب',
  },
  empty: {
    noMatch: 'لا توجد مشاريع تطابق بحثك',
    noArchived: 'لا توجد مشاريع مؤرشفة',
    none: 'لا توجد مشاريع بعد',
    hint: 'ابدأ من مثال — كمصدر 5 V على مقاومة 1 kΩ — وشغّل محاكاة حقيقية باستخدام ngspice.',
  },
  renameDialog: {
    title: 'إعادة تسمية المشروع',
    name: 'الاسم',
  },
  deleteDialog: {
    title: 'حذف المشروع؟',
    description: 'سيُحذف «{name}» نهائيًا مع جميع إصداراته ونتائج المحاكاة الخاصة به.',
    confirm: 'حذف نهائي',
  },
  newProjectDialog: {
    title: 'مشروع جديد',
    description: 'ابدأ من ورقة فارغة أو من مثال دائرة تم التحقق منه.',
    name: 'الاسم',
    untitled: 'مشروع بلا عنوان',
    descriptionLabel: 'الوصف',
    create: 'إنشاء المشروع',
    failed: 'تعذّر إنشاء المشروع',
  },
};
