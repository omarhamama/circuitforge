import { analogIcs } from './library-parts/analog-ics';
import { devices } from './library-parts/devices';
import { logicIcs } from './library-parts/logic-ics';
import type { library as en } from '../en/library';
import type { Translation } from '../types';

const delay = { label: 'تأخير الانتشار', description: 'تأخير قصوري: تُرشَّح نبضات الدخل الأقصر منه.' };
const colors = { red: 'أحمر', green: 'أخضر', yellow: 'أصفر', blue: 'أزرق' };
const powerUp = { '0': '0 (ممسوح)', '1': '1 (مضبوط)', X: 'مجهول (X) حتى نبضة ساعة أو إعادة ضبط' };
const connector = 'مجرد نقطة توصيل في المحاكاة: أضف مصدرًا لتغذية الدائرة.';

export const library: Translation<typeof en> = {
  categories: {
    passive: 'المكوّنات السلبية',
    sources: 'المصادر',
    semiconductors: 'أشباه الموصلات',
    'analog-ics': 'دوائر متكاملة تماثلية',
    control: 'المفاتيح',
    connectors: 'الموصلات',
    logic: 'البوابات المنطقية',
    'logic-ics': 'دوائر متكاملة منطقية',
    sequential: 'القلابات والعدّادات',
    'digital-io': 'المداخل والمخارج الرقمية',
    microcontrollers: 'المتحكمات الدقيقة',
    'power-symbols': 'التغذية والأرضي',
    imported: 'المكوّنات المستوردة',
  },
  components: {
    resistor: {
      name: 'مقاومة',
      description: 'مقاومة خطية مثالية.',
      simulationModel: 'عنصر SPICE من النوع R',
      params: {
        resistance: { label: 'المقاومة' },
        tolerance: { label: 'السماحية' },
      },
    },
    potentiometer: {
      name: 'مقاومة متغيرة (بوتنشيومتر)',
      description: 'مقاومة متغيرة بثلاثة أطراف. موضع المنزلق 0 = عند الطرف 1، و1 = عند الطرف 2.',
      simulationModel: 'عنصرا SPICE من النوع R مقسومان عند المنزلق (1 mΩ على الأقل لكل منهما)',
      params: {
        resistance: { label: 'المقاومة الكلية' },
        position: { label: 'موضع المنزلق (0–1)' },
      },
    },
    capacitor: {
      name: 'مكثف',
      description: 'مكثف مثالي غير قطبي.',
      simulationModel: 'عنصر SPICE من النوع C',
      params: {
        capacitance: { label: 'السعة' },
        ic: { label: 'الجهد الابتدائي', description: 'يستخدمه التحليل العابر عند تفعيل «استخدام الشروط الابتدائية».' },
      },
    },
    capacitor_polarized: {
      name: 'مكثف قطبي',
      description: 'مكثف إلكتروليتي أو تنتالوم. الطرف 1 هو الموجب. يُمثَّل كمكثف مثالي (دون تأثيرات القطبية).',
      simulationModel: 'عنصر SPICE من النوع C',
      params: {
        capacitance: { label: 'السعة' },
        ic: { label: 'الجهد الابتدائي', description: 'يستخدمه التحليل العابر عند تفعيل «استخدام الشروط الابتدائية».' },
      },
    },
    inductor: {
      name: 'ملف',
      description: 'ملف مثالي.',
      simulationModel: 'عنصر SPICE من النوع L',
      params: {
        inductance: { label: 'المحاثة' },
        ic: { label: 'التيار الابتدائي' },
      },
    },
    dc_voltage_source: {
      name: 'مصدر جهد DC',
      description: 'مصدر جهد DC مثالي. الطرف 1 (+) هو الموجب.',
      simulationModel: 'عنصر SPICE من النوع V (DC)',
      params: {
        voltage: { label: 'الجهد' },
      },
    },
    battery: {
      name: 'بطارية',
      description: 'مصدر جهد DC مع مقاومة داخلية على التوالي. الطرف 1 (+) هو الموجب.',
      simulationModel: 'عنصر SPICE من النوع V على التوالي مع عنصر R',
      params: {
        voltage: { label: 'الجهد' },
        resistance: { label: 'المقاومة الداخلية' },
      },
    },
    sine_voltage_source: {
      name: 'مصدر جهد جيبي',
      description: 'مصدر جهد جيبي: V(t) = offset + amplitude·sin(2π·f·(t−delay) + phase). قيمة DC تساوي الإزاحة.',
      simulationModel: 'عنصر SPICE من النوع V بشكل موجة SIN()',
      params: {
        amplitude: { label: 'السعة القصوى' },
        frequency: { label: 'التردد' },
        offset: { label: 'إزاحة DC' },
        delay: { label: 'التأخير' },
        damping: { label: 'معامل التخميد' },
        phase: { label: 'الطور' },
        acMagnitude: { label: 'مقدار AC', description: 'مقدار الإشارة الصغيرة لتحليل AC (مخطط له).' },
      },
    },
    pulse_voltage_source: {
      name: 'مصدر جهد نبضي',
      description: 'مصدر نبضات أو موجة مربعة دورية. قيمة DC تساوي المستوى الابتدائي.',
      simulationModel: 'عنصر SPICE من النوع V بشكل موجة PULSE()',
      params: {
        v1: { label: 'المستوى الابتدائي' },
        v2: { label: 'مستوى النبضة' },
        delay: { label: 'التأخير' },
        rise: { label: 'زمن الصعود' },
        fall: { label: 'زمن الهبوط' },
        width: { label: 'عرض النبضة' },
        period: { label: 'الدور' },
      },
    },
    dc_current_source: {
      name: 'مصدر تيار DC',
      description: 'مصدر تيار DC مثالي. يُظهر السهم التيار الاصطلاحي: يخرج من المصدر عند الطرف 1.',
      simulationModel: 'عنصر SPICE من النوع I (DC)',
      params: {
        current: { label: 'التيار' },
      },
    },
    diode: {
      name: 'ثنائي',
      description: 'ثنائي سيليكون عام للإشارات الصغيرة (≈0.7 V عند 10 mA).',
      simulationModel: 'عنصر SPICE من النوع D، نموذج سيليكون عام',
      params: {
        model: { label: 'النموذج' },
      },
      options: {
        model: { generic: 'سيليكون عام' },
      },
    },
    zener: {
      name: 'ثنائي زينر',
      description: 'ثنائي زينر بجهد انهيار قابل للضبط (نموذج عام).',
      simulationModel: 'عنصر SPICE من النوع D مع ضبط BV على جهد زينر',
      params: {
        breakdown: { label: 'جهد زينر' },
      },
    },
    led: {
      name: 'ثنائي باعث للضوء (LED)',
      description: 'ثنائي باعث للضوء (نموذج عام لكل لون). يضيء عندما يتجاوز التيار الأمامي المحاكى 0.5 mA.',
      simulationModel: 'عنصر SPICE من النوع D، نموذج LED عام للون المختار',
      params: {
        color: { label: 'اللون' },
      },
      options: {
        color: { red: 'أحمر (Vf ≈ 1.9 V عند 10 mA)', yellow: 'أصفر (Vf ≈ 2.0 V عند 10 mA)', green: 'أخضر (Vf ≈ 2.1 V عند 10 mA)', blue: 'أزرق (Vf ≈ 3.0 V عند 10 mA)', white: 'أبيض (Vf ≈ 3.1 V عند 10 mA)' },
      },
    },
    npn: {
      name: 'ترانزستور NPN',
      description: 'ترانزستور ثنائي القطبية NPN عام للإشارات الصغيرة (Gummel–Poon).',
      simulationModel: 'عنصر SPICE من النوع Q، نموذج NPN عام',
      params: {
        beta: { label: 'كسب التيار (BF)' },
      },
    },
    pnp: {
      name: 'ترانزستور PNP',
      description: 'ترانزستور ثنائي القطبية PNP عام للإشارات الصغيرة (Gummel–Poon).',
      simulationModel: 'عنصر SPICE من النوع Q، نموذج PNP عام',
      params: {
        beta: { label: 'كسب التيار (BF)' },
      },
    },
    switch_spst: {
      name: 'مفتاح (SPST)',
      description: 'مفتاح أحادي القطب أحادي الاتجاه. يُمثَّل كمقاومة: مقاومة التوصيل عند الإغلاق، ومقاومة القطع عند الفتح. بدّل الحالة وأعد تشغيل المحاكاة.',
      simulationModel: 'عنصر SPICE من النوع R (Ron عند الإغلاق، Roff عند الفتح)',
      params: {
        state: { label: 'الحالة' },
        ron: { label: 'مقاومة التوصيل' },
        roff: { label: 'مقاومة القطع' },
      },
      options: {
        state: { open: 'مفتوح', closed: 'مغلق' },
      },
    },
    connector_1x02: {
      name: 'موصل ⁦1×2⁩',
      description: `موصل بطرفين (رأس دبابيس أو كتلة أطراف). ${connector}`,
      simulationModel: 'توصيل فقط (دون عنصر كهربائي)',
    },
    connector_1x03: {
      name: 'موصل ⁦1×3⁩',
      description: `موصل بثلاثة أطراف (رأس دبابيس). ${connector}`,
      simulationModel: 'توصيل فقط (دون عنصر كهربائي)',
    },
    connector_1x04: {
      name: 'موصل ⁦1×4⁩',
      description: `موصل بأربعة أطراف (رأس دبابيس). ${connector}`,
      simulationModel: 'توصيل فقط (دون عنصر كهربائي)',
    },
    ground: {
      name: 'الأرضي',
      description: 'أرضي الدائرة (مرجع 0 V، عقدة SPICE رقم 0). تحتاج إليه كل دائرة تجري محاكاتها.',
    },
    power_port: {
      name: 'منفذ التغذية',
      description: 'يسمّي شبكة تغذية عامة (مثل VCC أو +5V). لا يوفّر جهدًا، لذا صِل مصدرًا بالشبكة.',
      params: {
        net: { label: 'اسم الشبكة' },
      },
    },
    and_gate: {
      name: 'بوابة AND',
      description: 'بوابة AND بمدخلين.',
      logicModel: 'AND رباعية الحالات بتأخير قصوري',
      params: { delay },
    },
    nand_gate: {
      name: 'بوابة NAND',
      description: 'بوابة NAND بمدخلين.',
      logicModel: 'NAND رباعية الحالات بتأخير قصوري',
      params: { delay },
    },
    or_gate: {
      name: 'بوابة OR',
      description: 'بوابة OR بمدخلين.',
      logicModel: 'OR رباعية الحالات بتأخير قصوري',
      params: { delay },
    },
    nor_gate: {
      name: 'بوابة NOR',
      description: 'بوابة NOR بمدخلين.',
      logicModel: 'NOR رباعية الحالات بتأخير قصوري',
      params: { delay },
    },
    xor_gate: {
      name: 'بوابة XOR',
      description: 'بوابة XOR بمدخلين.',
      logicModel: 'XOR رباعية الحالات بتأخير قصوري',
      params: { delay },
    },
    xnor_gate: {
      name: 'بوابة XNOR',
      description: 'بوابة XNOR بمدخلين.',
      logicModel: 'XNOR رباعية الحالات بتأخير قصوري',
      params: { delay },
    },
    not_gate: {
      name: 'بوابة NOT (عاكس)',
      description: 'عاكس منطقي.',
      logicModel: 'عاكس رباعي الحالات بتأخير قصوري',
      params: { delay },
    },
    buffer_gate: {
      name: 'عازل منطقي',
      description: 'عازل منطقي غير عاكس.',
      logicModel: 'عازل رباعي الحالات بتأخير قصوري',
      params: { delay },
    },
    tristate_buffer: {
      name: 'عازل ثلاثي الحالات',
      description: 'عازل بتمكين فعّال عند المستوى المرتفع؛ يكون الخرج عالي المعاوقة (Z) عند التعطيل. يمكن لعدة عوازل مشاركة ناقل واحد.',
      logicModel: 'عازل ثلاثي الحالات رباعي الحالات (Z عند التعطيل، وX عندما يكون التمكين مجهولًا)',
      params: { delay },
    },
    d_flipflop: {
      name: 'قلاب D',
      description: 'قلاب D يعمل على الحافة الصاعدة، مع ضبط ومسح غير متزامنين فعّالين عند المستوى المنخفض (مثل نصف 74HC74). يكون PRE/CLR غير الموصولين غير فعّالين.',
      logicModel: 'قلاب D رباعي الحالات، حافة صاعدة، PRE/CLR غير متزامنين',
      params: {
        delay,
        initial: { label: 'الحالة عند بدء التشغيل' },
      },
      options: {
        initial: powerUp,
      },
    },
    jk_flipflop: {
      name: 'قلاب JK',
      description: 'قلاب JK يعمل على الحافة الصاعدة (00 احتفاظ، 01 مسح، 10 ضبط، 11 تبديل) مع ضبط ومسح غير متزامنين فعّالين عند المستوى المنخفض.',
      logicModel: 'قلاب JK رباعي الحالات، حافة صاعدة، PRE/CLR غير متزامنين',
      params: {
        delay,
        initial: { label: 'الحالة عند بدء التشغيل' },
      },
      options: {
        initial: powerUp,
      },
    },
    counter_4bit: {
      name: 'عدّاد 4 بت',
      description: 'عدّاد ثنائي تصاعدي متزامن 4 بت: يعدّ على الحواف الصاعدة للإشارة CLK ما دام EN مرتفعًا؛ مسح غير متزامن فعّال عند المستوى المنخفض؛ يكون TC مرتفعًا عندما يبلغ العدّ 15. إذا لم يُوصَل EN فإنه يعدّ، وإذا لم يُوصَل CLR فهو غير فعّال.',
      logicModel: 'عدّاد متزامن 4 بت رباعي الحالات',
      params: {
        delay,
        initial: { label: 'الحالة عند بدء التشغيل' },
      },
      options: {
        initial: { '0': '0', X: 'مجهول (X) حتى المسح' },
      },
    },
    clock_source: {
      name: 'مولّد ساعة',
      description: 'ساعة رقمية: منخفضة حتى تأخير البدء، ثم مرتفعة لمدة دورة العمل × الدور، ومنخفضة لبقية كل دور.',
      logicModel: 'ساعة رقمية مثالية',
      params: {
        frequency: { label: 'التردد' },
        duty: { label: 'دورة العمل (0–1)' },
        delay: { label: 'تأخير البدء' },
      },
    },
    logic_switch: {
      name: 'مفتاح منطقي',
      description: 'مفتاح تبديل يفرض 0 أو 1 ثابتًا. انقره أثناء تشغيل محاكاة منطقية مباشرة لقلبه.',
      logicModel: 'مصدر منطقي تفاعلي',
      params: {
        state: { label: 'الحالة' },
      },
      options: {
        state: { '0': '0 (منخفض)', '1': '1 (مرتفع)' },
      },
    },
    logic_button: {
      name: 'زر ضغط (منطقي)',
      description: 'زر لحظي: يُخرج مستوى التحرير، والمستوى المعاكس ما دمت تضغط عليه أثناء محاكاة منطقية مباشرة. يجعله الخيار «مفتوح» زرًا إلى الأرضي يطفو عند تحريره، فاستخدمه مع مقاومة رفع (طرف INPUT_PULLUP في متحكم دقيق أو مكوّن pull-up).',
      logicModel: 'مصدر منطقي لحظي تفاعلي',
      params: {
        released: { label: 'المستوى عند التحرير' },
      },
      options: {
        released: { '0': '0 (عند الضغط = 1)', '1': '1 (عند الضغط = 0)', Z: 'مفتوح (عند الضغط = 0، إلى الأرضي)' },
      },
    },
    logic_high: {
      name: 'مستوى منطقي مرتفع (HIGH)',
      description: 'يثبّت الشبكة على المستوى المنطقي 1.',
      logicModel: 'مستوى منطقي ثابت',
    },
    logic_low: {
      name: 'مستوى منطقي منخفض (LOW)',
      description: 'يثبّت الشبكة على المستوى المنطقي 0.',
      logicModel: 'مستوى منطقي ثابت',
    },
    pull_up: {
      name: 'مقاومة رفع (منطقية)',
      description: 'ترفع الشبكة إلى المستوى المرتفع بقوة ضعيفة، وأي خرج فعّال يتغلب عليها. تُبقي النواقل المحرَّرة والمداخل المفتوحة عند مستوى محدد.',
      logicModel: 'قائد منطقي ضعيف (مقاومي)',
    },
    pull_down: {
      name: 'مقاومة خفض (منطقية)',
      description: 'تخفض الشبكة إلى المستوى المنخفض بقوة ضعيفة، وأي خرج فعّال يتغلب عليها. تُبقي النواقل المحرَّرة والمداخل المفتوحة عند مستوى محدد.',
      logicModel: 'قائد منطقي ضعيف (مقاومي)',
    },
    logic_indicator: {
      name: 'مؤشر منطقي',
      description: 'يضيء عندما يكون مدخله 1 أثناء المحاكاة المنطقية (مِجَسّ منطقي مثالي لا يسحب تيارًا). يُظهر X بالأحمر وZ مفرغًا.',
      logicModel: 'مِجَسّ منطقي (مدخل فقط)',
      params: {
        color: { label: 'اللون' },
      },
      options: {
        color: colors,
      },
    },
    seven_segment: {
      name: 'شاشة سباعية المقاطع',
      description: 'شاشة سباعية المقاطع بمستويات منطقية: يضيء المقطع عندما يكون مدخله 1 (مثالية، لا تسحب تيارًا).',
      logicModel: 'شاشة منطقية (مداخل فقط)',
      params: {
        color: { label: 'اللون' },
      },
      options: {
        color: colors,
      },
    },
    arduino_uno: {
      name: 'Arduino Uno (ATmega328P)',
      description: 'لوحة Arduino Uno R3. يشغّل المتحكم ATmega328P برنامجك الثابت (شيفرة Arduino أو لغة C لمعالجات AVR، تُترجَم بسلسلة الأدوات الحقيقية) في محاكي AVR، فيقود الدائرة ويقرؤها عبر D0–D13 وA0–A5. يتبع ثنائي L الموجود على اللوحة الطرف D13.',
      simulationModel: 'تغذية اللوحة: مصدران مثاليان 5 V و3.3 V بالنسبة إلى GND (أطراف GPIO يحاكيها محاكي AVR)',
      logicModel: 'ATmega328P يشغّل برنامجه الثابت في محاكي AVR (avr8js)؛ التغذية خطوط مثالية',
      params: {
        ledColor: { label: 'لون ثنائي L' },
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
    blank: { name: 'مشروع فارغ', description: 'ورقة مخطط فارغة.' },
    'dc-resistor': {
      name: 'المثال A — 5 V على 1 kΩ',
      description: 'مصدر DC بجهد 5 V يغذّي مقاومة 1 kΩ. شغّل تحليل نقطة التشغيل.',
      expected: 'V(R1) = 5 V، I(R1) = 5 mA، P(R1) = 25 mW',
    },
    'rc-charging': {
      name: 'المثال B — شحن RC',
      description: 'قفزة من 0 إلى 5 V تشحن مكثفًا سعته 1 µF عبر 1 kΩ (τ = 1 ms). شغّل التحليل العابر.',
      expected: 'يبلغ V(C1) نسبة 63.2 % من 5 V (3.16 V) عند t = τ = 1 ms و99.3 % عند 5 ms',
    },
    'voltage-divider': {
      name: 'المثال C — مجزّئ الجهد',
      description: 'مقاومتان متساويتان 10 kΩ تقسمان 10 V. شغّل تحليل نقطة التشغيل.',
      expected: 'V(VMID) = 5 V، I = 0.5 mA',
    },
    'led-current': {
      name: 'LED مع مقاومة تحديد التيار',
      description: 'جهد 5 V يغذّي LED أحمر عبر 220 Ω. جرّب مسح DC للمصدر V1 لرؤية ركبة الثنائي.',
      expected: 'I(D1) ≈ 14 mA، V(D1) ≈ 1.9 V؛ يُرسم LED مضاءً',
    },
    'and-gate-led': {
      name: 'المثال D — جدول الحقيقة لبوابة AND',
      description: 'مفتاحان منطقيان يقودان بوابة AND. يضيء الخرج مؤشرًا منطقيًا، وعبر الواجهة من الرقمي إلى التناظري، LED حقيقيًا مع مقاومة 330 Ω. شغّل المحاكاة المنطقية (يتيح الوضع المباشر النقر على المفاتيح)، أو نقطة التشغيل لرؤية تيار LED من ngspice.',
      expected: 'لا يضيء الخرج وLED إلا عند A = 1، B = 1 (LED ≈ 8 mA من 5 V عبر 50 Ω + 330 Ω)',
    },
    'arduino-blink': {
      name: 'المثال F — LED وامض مع ATmega328P',
      description: 'لوحة Arduino Uno تشغّل الشيفرة Blink: يقود D13 مقاومة 220 Ω وLED أحمر. افتح تبويب البرنامج الثابت واضغط تشغيل: تُترجَم الشيفرة بسلسلة أدوات Arduino الحقيقية وينفّذها محاكي ATmega328P؛ يتبع ثنائي L على اللوحة وLED الخارجي الطرف D13، ويعرض المراقب التسلسلي مخرجات الشيفرة.',
      expected: 'يتبدّل D13 كل 500 ms (delay() على Timer0)؛ وعندما يكون مرتفعًا يمر في LED تيار ≈ 11 mA (نقطة تشغيل ngspice، 5 V خلف 50 Ω + 220 Ω)؛ ويطبع المنفذ التسلسلي "Blink started"',
    },
    'traffic-lights': {
      name: 'المثال G — إشارات مرور لتقاطع أربعة شوارع',
      description: 'لوحة Arduino Uno تدير إشارات مرور تقاطع من أربعة شوارع: لكل شارع LED أحمر وأصفر وأخضر مع مقاومة 220 Ω، على الأطراف D2–D13. يتناوب اتجاها شمال–جنوب وشرق–غرب (أخضر 5 s، ثم أصفر 2 s، ثم 1 s أحمر للجميع). افتح تبويب البرنامج الثابت واضغط تشغيل: تُترجَم الشيفرة وينفّذها محاكي ATmega328P، وتتبعها مصابيح LED، ويذكر المراقب التسلسلي اسم كل مرحلة.',
      expected: 'شمال–جنوب أخضر مع شرق–غرب أحمر لمدة 5 s، ثم شمال–جنوب أصفر لمدة 2 s، ثم أحمر للجميع لمدة 1 s، ثم الأمر نفسه لشرق–غرب (دورة 16 s)؛ يمر في كل LED مضاء تيار ≈ 11 mA (5 V خلف 50 Ω + 220 Ω)؛ ويطبع المنفذ التسلسلي "Traffic lights started" وكل مرحلة',
    },
    'binary-counter': {
      name: 'عدّاد ثنائي (ساعة + عدّاد)',
      description: 'ساعة بتردد 2 Hz تقود عدّادًا 4 بت تضيء مخارجه أربعة مؤشرات. ابدأ المحاكاة المنطقية المباشرة لمشاهدته يعدّ، أو شغّلها واقرأ المخطط الزمني.',
      expected: 'يتبدّل Q0 كل 0.5 s، وQ1 كل 1 s، وQ2 كل 2 s، وQ3 كل 4 s',
    },
    'led-pcb': {
      name: 'المثال E — لوحة دوائر مطبوعة لثنائي LED',
      description: 'مدخل التغذية J1 والمقاومة R1 بقيمة 330 Ω وLED D1، موضوعة وموجّهة على لوحة بطبقتين مقاسها ⁦30 × 20 mm⁩. افتح تبويب لوحة PCB وشغّل DRC.',
      expected: 'DRC: لا أخطاء، ولا اتصالات غير موجّهة؛ ويُحاكى المخطط مع V1 (تيار LED ≈ 9 mA)',
    },
  },
  /** Model source notes (metadata.modelSource), keyed by the library's English text. */
  modelSources: {
    'None: an imported part has no simulation model': 'لا يوجد: المكوّن المستورد ليس له نموذج محاكاة',
    'Generic approximate model by CircuitForge (not a vendor model)': 'نموذج تقريبي عام من CircuitForge (ليس نموذجًا من الشركة المصنّعة)',
    'ATmega328P instruction-level emulation by avr8js (MIT, Wokwi); firmware compiled with arduino-cli / avr-gcc': 'محاكاة ATmega328P على مستوى التعليمات بواسطة avr8js (MIT، Wokwi)؛ ويُترجَم البرنامج الثابت باستخدام arduino-cli / avr-gcc',
    'CircuitForge 4-state logic model (ideal timing, no setup/hold checks)': 'نموذج CircuitForge المنطقي رباعي الحالات (توقيت مثالي، دون فحص setup/hold)',
    'Ideal SPICE primitive': 'عنصر SPICE أولي مثالي',
    'None: a connector is a connection point': 'لا يوجد: الموصل مجرد نقطة توصيل',
  },
};
