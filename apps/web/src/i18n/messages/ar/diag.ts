import type { diag as en, ItemLabels } from '../en/diag';
import { crossVariants, itemVariants, pairVariants, variants } from '../en/diag';
import { plural } from '../types';
import type { Translation } from '../types';

type Texts = Record<string, string>;

/** After «{ref}: {label}:» or a field label. */
const parse: Texts = {
  empty: 'القيمة فارغة',
  tooLong: 'القيمة طويلة جدًا',
  unknownPrefix: 'بادئة غير معروفة «{prefix}»',
  notNumber: '«{input}» ليس رقمًا',
  unexpected: '«{rest}» غير متوقع في «{input}»',
  unexpectedUnit: '«{rest}» غير متوقع في «{input}» (الوحدة: {unit})',
  outOfRange: '«{input}» خارج النطاق',
  other: '{error}',
};

const bounds: Texts = {
  netName: 'يمكن أن تحتوي أسماء الشبكات على حروف وأرقام و_ + - . / (48 حرفًا كحد أقصى)',
  chooseOne: 'اختر أحد الخيارات: {options}',
  required: 'القيمة مطلوبة',
  greaterThan: 'يجب أن تكون القيمة أكبر من {min}',
  atLeast: 'يجب ألا تقل القيمة عن {min}',
  atMost: 'يجب ألا تزيد القيمة على {max}',
};

const check: Texts = { ...parse, ...bounds };

const run: Texts = {
  ...parse,
  required: bounds.required!,
  greaterThan: bounds.greaterThan!,
  atLeast: bounds.atLeast!,
  atMost: bounds.atMost!,
  notOption: '«{value}» ليس خيارًا صالحًا',
  ledColor: 'لون LED غير معروف «{value}»',
};

/** The problem on its own (properties panel). */
const bare: Texts = {
  ...parse,
  netName: bounds.netName!,
  chooseOne: bounds.chooseOne!,
  required: 'قيمة {label} مطلوبة',
  greaterThan: 'يجب أن تكون قيمة {label} أكبر من {min}',
  atLeast: 'يجب ألا تقل قيمة {label} عن {min}',
  atMost: 'يجب ألا تزيد قيمة {label} على {max}',
};

const analysisFields: Texts = {
  sweepStart: 'بداية المسح',
  sweepStop: 'نهاية المسح',
  sweepStep: 'خطوة المسح',
  stopTime: 'زمن الإيقاف',
  timeStep: 'الخطوة الزمنية',
  startTime: 'زمن البداية',
};

const interfaceFields: Texts = {
  vdd: 'جهد المستوى المرتفع',
  outputResistance: 'مقاومة الخرج',
  edgeTime: 'زمن الحافة',
};

const items: ItemLabels = {
  pad: 'الوسادة {#Pad}',
  track: 'المسار ({#Net})',
  trackNoNet: 'المسار',
  via: 'الثقب الموصل ({#Net})',
  viaNoNet: 'الثقب الموصل',
  hole: 'الثقب ({#Net})',
  holeNoNet: 'الثقب',
};

/** Adds the net after an item unless its label already shows it. */
const withNet = (item: string, net: string) => (item.includes(net) ? item : `${item} (${net})`);

const messages: Translation<typeof en> = {
  UNKNOWN_COMPONENT: '{ref}: نوع مكوّن غير معروف «{type}»',
  PIN_GEOMETRY_MISMATCH: '{ref}: مواضع الأطراف المخزّنة لا تطابق الرمز',
  INVALID_PARAMETER: {
    ...variants('', check, (text) => `{ref}: {label}: ${text}`),
    ...variants('sim.', run, (text) => `{ref}: {label}: ${text}`),
  },
  UNCONNECTED_PIN: {
    port: '{name} {ref} غير موصول',
    pin: 'الطرف {pin} غير موصول',
    namedPin: 'الطرف {pin} ({pinName}) غير موصول',
  },
  UNUSED_JUNCTION: 'الوصلة ليست على سلكين أو أكثر',
  PROBE_UNCONNECTED: {
    voltage: 'المِجَسّ {probe} ليس على سلك أو طرف',
    current: 'يجب وضع مِجَسّ التيار {probe} على طرف مكوّن',
  },
  DUPLICATE_REFERENCE: {
    default: plural({
      zero: 'مرجع مكرر {ref} (لا مكوّنات)',
      one: 'مرجع مكرر {ref} (مكوّن واحد)',
      two: 'مرجع مكرر {ref} (مكوّنان)',
      few: 'مرجع مكرر {ref} ({count} مكوّنات)',
      many: 'مرجع مكرر {ref} ({count} مكوّنًا)',
      other: 'مرجع مكرر {ref} ({count} مكوّن)',
    }),
    digital: 'مكوّنان رقميان يحملان الاسم {name}',
  },
  DANGLING_WIRE: 'طرف السلك غير موصول بأي شيء',
  NET_NAME_CONFLICT: plural({
    zero: 'الشبكة {net} تحمل أيضًا التسميات {names}',
    one: 'الشبكة {net} تحمل أيضًا التسمية {names}',
    two: 'الشبكة {net} تحمل أيضًا التسميتين {names}',
    few: 'الشبكة {net} تحمل أيضًا التسميات {names}',
    many: 'الشبكة {net} تحمل أيضًا التسميات {names}',
    other: 'الشبكة {net} تحمل أيضًا التسميات {names}',
  }),
  SINGLE_PIN_NET: 'الشبكة {net} تتصل بطرف واحد فقط ({pin})',

  UNSUPPORTED_COMPONENT: 'ليس للمكوّن {ref} ({name}) نموذج محاكاة',
  NOT_SIMULATED: '\u2068{ref}\u2069 (\u2068{name}\u2069) مكوّن مستورد بلا نموذج محاكاة: تستبعده المحاكاة',
  DUPLICATE_ELEMENT: {
    shared: '{ref} و{other} يُنتجان اسم عنصر SPICE نفسه «{element}» (يجب أن تختلف المراجع بصرف النظر عن حالة الأحرف)',
    invalid: '{ref}: «{element}» ليس اسم عنصر SPICE صالحًا',
  },
  MODEL_CONFLICT: 'نموذجان مختلفان يحملان الاسم {model}',
  MCU_ANALOG: plural({
    zero: 'الأطراف {pins} تقود مكوّنات تناظرية. لا يمكن للأطراف التي يقودها البرنامج الثابت تغذية تحليل تناظري بعد: شغّل البرنامج الثابت مباشرةً بدلًا من ذلك، فتتبعه المكوّنات التناظرية عبر نقاط تشغيل DC.',
    one: 'الطرف {pins} يقود مكوّنات تناظرية. لا يمكن للأطراف التي يقودها البرنامج الثابت تغذية تحليل تناظري بعد: شغّل البرنامج الثابت مباشرةً بدلًا من ذلك، فتتبعه المكوّنات التناظرية عبر نقاط تشغيل DC.',
    two: 'الطرفان {pins} يقودان مكوّنات تناظرية. لا يمكن للأطراف التي يقودها البرنامج الثابت تغذية تحليل تناظري بعد: شغّل البرنامج الثابت مباشرةً بدلًا من ذلك، فتتبعه المكوّنات التناظرية عبر نقاط تشغيل DC.',
    few: 'الأطراف {pins} تقود مكوّنات تناظرية. لا يمكن للأطراف التي يقودها البرنامج الثابت تغذية تحليل تناظري بعد: شغّل البرنامج الثابت مباشرةً بدلًا من ذلك، فتتبعه المكوّنات التناظرية عبر نقاط تشغيل DC.',
    many: 'الأطراف {pins} تقود مكوّنات تناظرية. لا يمكن للأطراف التي يقودها البرنامج الثابت تغذية تحليل تناظري بعد: شغّل البرنامج الثابت مباشرةً بدلًا من ذلك، فتتبعه المكوّنات التناظرية عبر نقاط تشغيل DC.',
    other: 'الأطراف {pins} تقود مكوّنات تناظرية. لا يمكن للأطراف التي يقودها البرنامج الثابت تغذية تحليل تناظري بعد: شغّل البرنامج الثابت مباشرةً بدلًا من ذلك، فتتبعه المكوّنات التناظرية عبر نقاط تشغيل DC.',
  }),
  EMPTY_CIRCUIT: {
    default: 'لا يحتوي المخطط على مكوّنات قابلة للمحاكاة',
    digitalOnly: 'هذه الدائرة رقمية فقط: اختر المحاكاة المنطقية (تحتاج التحليلات التناظرية إلى مكوّنات تناظرية)',
  },
  MISSING_GROUND: {
    default: 'لا يوجد مرجع أرضي: ضع رمز الأرضي ووصّله بالدائرة',
    unconnected: 'رمز الأرضي غير موصول بأي مكوّن تجري محاكاته',
  },
  FLOATING_NODE: 'عقدة عائمة: الشبكة {net} تتصل بطرف واحد فقط ({pins})',
  VOLTAGE_LOOP: '{ref} يُغلق حلقة من مصادر الجهد و/أو الملفات (دائرة غير قابلة للحل)',
  NO_DC_PATH: {
    default: 'لا يوجد للشبكة {net} مسار DC إلى الأرضي (لا يصلها سوى مكثفات أو مصادر تيار). أضف مسارًا إلى الأرضي أو استخدم الشروط الابتدائية في التحليل العابر',
    initialConditions: 'لا يوجد للشبكة {net} مسار DC إلى الأرضي (لا يصلها سوى مكثفات أو مصادر تيار)',
  },
  TOO_LARGE: plural({
    zero: 'لا تحتوي الدائرة على عناصر SPICE (الحد {limit})',
    one: 'تحتوي الدائرة على عنصر SPICE واحد (الحد {limit})',
    two: 'تحتوي الدائرة على عنصرَي SPICE (الحد {limit})',
    few: 'تحتوي الدائرة على {count} عناصر SPICE (الحد {limit})',
    many: 'تحتوي الدائرة على {count} عنصرًا من عناصر SPICE (الحد {limit})',
    other: 'تحتوي الدائرة على {count} عنصر SPICE (الحد {limit})',
  }),
  INVALID_ANALYSIS: {
    ...crossVariants('', analysisFields, parse, (field, text) => `${field}: ${text}`),
    ...crossVariants('interface.', interfaceFields, { ...parse, positive: 'يجب أن تكون القيمة أكبر من 0' }, (field, text) => `الواجهة الرقمية: ${field}: ${text}`),
    'stopTime.positive': 'زمن الإيقاف: يجب أن يكون أكبر من الصفر',
    logicInNgspice: 'تجري المحاكاة المنطقية في المحاكي المنطقي، وليس في ngspice',
    sweepSource: 'مصدر مسح DC «{source}» ليس مصدر جهد أو تيار في هذه الدائرة',
    sweepSourceMissing: 'اختر مصدرًا لمسحه في تحليل مسح DC',
    sweepDirection: 'يجب أن تكون خطوة المسح غير صفرية وأن تتجه من البداية نحو النهاية',
    sweepPoints: plural({
      zero: 'لا نقاط في مسح DC (الحد {limit})؛ زِد الخطوة',
      one: 'يحتوي مسح DC على نقطة واحدة (الحد {limit})؛ زِد الخطوة',
      two: 'يحتوي مسح DC على نقطتين (الحد {limit})؛ زِد الخطوة',
      few: 'يحتوي مسح DC على {count} نقاط (الحد {limit})؛ زِد الخطوة',
      many: 'يحتوي مسح DC على {count} نقطةً (الحد {limit})؛ زِد الخطوة',
      other: 'يحتوي مسح DC على {count} نقطة (الحد {limit})؛ زِد الخطوة',
    }),
    tranPositive: 'يجب أن يكون زمن الإيقاف والخطوة الزمنية أكبر من الصفر',
    tranStart: 'يجب أن يكون زمن البداية بين 0 وزمن الإيقاف',
    tranPoints: plural({
      zero: 'لن يُنتج التحليل العابر أي نقاط (الحد {limit})؛ زِد الخطوة الزمنية',
      one: 'سيُنتج التحليل العابر نقطة واحدة (الحد {limit})؛ زِد الخطوة الزمنية',
      two: 'سيُنتج التحليل العابر نقطتين (الحد {limit})؛ زِد الخطوة الزمنية',
      few: 'سيُنتج التحليل العابر {count} نقاط (الحد {limit})؛ زِد الخطوة الزمنية',
      many: 'سيُنتج التحليل العابر {count} نقطةً (الحد {limit})؛ زِد الخطوة الزمنية',
      other: 'سيُنتج التحليل العابر {count} نقطة (الحد {limit})؛ زِد الخطوة الزمنية',
    }),
    liveLevels: 'لا يمكن حل مستويات الواجهة المباشرة إلا كنقطة تشغيل DC',
  },
  BRIDGE_LEVEL_UNKNOWN: 'الشبكة {net} ليست واجهة من الرقمي إلى التناظري في هذه الدائرة',
  BRIDGE_LEVEL_MISSING: 'لم يُحدَّد مستوى منطقي للشبكة {net}',

  SUPPLY_SHORT: plural({ other: 'الشبكة {net} تصل {pins} بمصدر تغذية بمستوى مختلف: هذه دائرة قصر' }),
  ANALOG_TO_DIGITAL: plural({
    zero: 'المداخل {inputs} تقرأ الشبكة {net} التي لا تقودها سوى مكوّنات تناظرية. الواجهات من التناظري إلى الرقمي غير مدعومة بعد؛ قُد المداخل من مكوّن منطقي.',
    one: 'المدخل {inputs} يقرأ الشبكة {net} التي لا تقودها سوى مكوّنات تناظرية. الواجهات من التناظري إلى الرقمي غير مدعومة بعد؛ قُد المدخل من مكوّن منطقي.',
    two: 'المدخلان {inputs} يقرآن الشبكة {net} التي لا تقودها سوى مكوّنات تناظرية. الواجهات من التناظري إلى الرقمي غير مدعومة بعد؛ قُد المدخلين من مكوّن منطقي.',
    few: 'المداخل {inputs} تقرأ الشبكة {net} التي لا تقودها سوى مكوّنات تناظرية. الواجهات من التناظري إلى الرقمي غير مدعومة بعد؛ قُد المداخل من مكوّن منطقي.',
    many: 'المداخل {inputs} تقرأ الشبكة {net} التي لا تقودها سوى مكوّنات تناظرية. الواجهات من التناظري إلى الرقمي غير مدعومة بعد؛ قُد المداخل من مكوّن منطقي.',
    other: 'المداخل {inputs} تقرأ الشبكة {net} التي لا تقودها سوى مكوّنات تناظرية. الواجهات من التناظري إلى الرقمي غير مدعومة بعد؛ قُد المداخل من مكوّن منطقي.',
  }),
  UNDRIVEN_INPUT: plural({
    zero: 'المداخل {inputs} غير مُقادة وستُقرأ قيمتها X',
    one: 'المدخل {inputs} غير مُقاد وستُقرأ قيمته X',
    two: 'المدخلان {inputs} غير مُقادين وستُقرأ قيمتهما X',
    few: 'المداخل {inputs} غير مُقادة وستُقرأ قيمتها X',
    many: 'المداخل {inputs} غير مُقادة وستُقرأ قيمتها X',
    other: 'المداخل {inputs} غير مُقادة وستُقرأ قيمتها X',
  }),
  MULTIPLE_DRIVERS: {
    default: plural({ other: 'الشبكة {net} تقودها {drivers}؛ وعند تعارض المخارج تصبح القيمة X' }),
    supply: plural({ other: 'الشبكة {net} تقودها {drivers} ومصدر تغذية؛ وعند تعارض المخارج تصبح القيمة X' }),
  },
  CLOCK_NEEDS_TRAN: 'مولّدات الساعة تقود هنا مكوّنات تناظرية: استخدم تحليلًا عابرًا (تحتاج نقطة التشغيل إلى دائرة تستقر)',
  DIGITAL_OSCILLATION: 'توقفت المحاكاة المنطقية: الحلقة التوافقية لا تستقر: أكثر من {limit} تحديث بلا تأخير عند t = {time}',
  DIGITAL_EVENT_LIMIT: 'توقفت المحاكاة المنطقية: تجاوز عدد الأحداث الحد {limit} عند t = {time} (تذبذب منفلت أو ساعة سريعة جدًا)',
  DIGITAL_NOT_STATIC: 'تتغير الدائرة الرقمية باستمرار، لذا ليس لها نقطة تشغيل DC؛ استخدم تحليلًا عابرًا',
  BRIDGE_UNKNOWN: {
    default: 'الخرج الرقمي على الشبكة {net} قيمته {value} عند t = {time}، وهي قيمة بلا جهد محدد (اضبط حالة بدء التشغيل أو أعد الضبط)',
    static: 'الخرج الرقمي على الشبكة {net} يستقر عند {value}، وهي قيمة بلا جهد محدد',
  },
  BRIDGE_TOO_BUSY: 'تتبدّل الشبكة {net} كثيرًا بحيث لا يمكن نقلها إلى المحاكاة التناظرية (قصّر التحليل أو أبطئ الساعة)',
  OSCILLATION: 'الحلقة التوافقية لا تستقر: أكثر من {limit} تحديث بلا تأخير عند t = {time}',
  EVENT_LIMIT: 'تجاوز عدد الأحداث الحد {limit} عند t = {time} (تذبذب منفلت أو ساعة سريعة جدًا)',
  PARAMETER_VALUE: bare,

  BOARD_OUTLINE: 'حدود اللوحة ليست شكلًا مغلقًا صالحًا',
  MISSING_FOOTPRINT: '{ref}: البصمة «{footprint}» غير موجودة في المكتبة',
  OUTSIDE_BOARD: '{ref} ليس بالكامل على اللوحة',
  COURTYARD_OVERLAP: 'تتداخل منطقتا المكوّنين {a} و{b}',
  TRACK_WIDTH: 'عرض المسار {width} أقل من الحد الأدنى {min}',
  VIA_DIAMETER: 'قطر الثقب الموصل {diameter} أقل من {min}',
  VIA_DRILL: 'قطر حفر الثقب الموصل {drill} أقل من {min}',
  ANNULAR_RING: 'الحلقة النحاسية للثقب الموصل {ring} أقل من {min}',
  CLEARANCE: {
    ...pairVariants('touch', items, (a, b) => `تلامس بين ${a} و${b}، لكن أحدهما بلا شبكة`),
    ...pairVariants('gap', items, (a, b) => `مسافة العزل {gap} بين ${a} و${b} أقل من {min}`),
  },
  SHORT: {
    ...pairVariants('items', items, (a, b) => `دائرة قصر: تلامس بين ${withNet(a, '{aNet}')} و${withNet(b, '{bNet}')}`),
    nets: 'يصل النحاس بين الشبكات {nets}',
  },
  HOLE_CLEARANCE: 'المسافة بين الثقبين {gap} (الحد الأدنى {min})',
  COPPER_OUTSIDE: {
    ...itemVariants(items, (item) => `جزء من ${item} خارج اللوحة`),
    drill: 'يوجد ثقب محفور خارج اللوحة',
  },
  EDGE_CLEARANCE: itemVariants(items, (item) => `المسافة بين ${item} وحافة اللوحة {gap} (الحد الأدنى {min})`),
  UNROUTED: plural({
    zero: 'الشبكة {net}: لا اتصالات غير موجّهة',
    one: 'الشبكة {net}: اتصال واحد غير موجّه',
    two: 'الشبكة {net}: اتصالان غير موجّهين',
    few: 'الشبكة {net}: {count} اتصالات غير موجّهة',
    many: 'الشبكة {net}: {count} اتصالًا غير موجّه',
    other: 'الشبكة {net}: {count} اتصال غير موجّه',
  }),
  DANGLING_TRACK: {
    default: 'طرف المسار غير موصول ({net})',
    noNet: 'طرف المسار غير موصول (بلا شبكة)',
  },
  SILK_OVER_PAD: 'الطباعة الحريرية تتداخل مع الوسادة {pad}',
};

/**
 * Every value is wrapped in a first-strong isolate (U+2068 … U+2069), so
 * references, net names, quantities ("1.49 mm") and quoted input keep their
 * own order and the punctuation around them stays in place inside the
 * right-to-left sentence.
 */
function isolate<T>(entry: T): T {
  if (typeof entry === 'string') return entry.replace(/\{(\w+)\}/g, '\u2068{$1}\u2069') as T;
  if (typeof entry === 'object' && entry !== null) return Object.fromEntries(Object.entries(entry).map(([k, v]) => [k, isolate(v)])) as T;
  return entry;
}

export const diag = isolate(messages);
