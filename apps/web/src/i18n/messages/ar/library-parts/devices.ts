import type { devices as en } from '../../en/library-parts/devices';
import type { Translation } from '../../types';

// Values with units inside Arabic text are wrapped in left-to-right isolates (U+2066 … U+2069).
const ledColors = { red: 'أحمر (Vf ≈ 1.9 V عند 10 mA)', yellow: 'أصفر (Vf ≈ 2.0 V عند 10 mA)', green: 'أخضر (Vf ≈ 2.1 V عند 10 mA)', blue: 'أزرق (Vf ≈ 3.0 V عند 10 mA)', white: 'أبيض (Vf ≈ 3.1 V عند 10 mA)' };

export const devices: Translation<typeof en> = {
  schottky: {
    name: 'ثنائي شوتكي',
    description: 'ثنائي شوتكي عام صغير (من فئة 1N5819 / BAT54): جهد أمامي منخفض، ⁦≈0.3 V⁩ عند ⁦10 mA⁩ و⁦≈0.37 V⁩ عند ⁦100 mA⁩؛ جهد الانهيار ⁦40 V⁩.',
    simulationModel: 'عنصر SPICE من النوع D، نموذج شوتكي عام',
  },
  push_button: {
    name: 'زر ضغط',
    description:
      'زر ضغط لحظي (مفتوح عادةً، مثل مفتاح لمسي ⁦6 mm⁩). يُمثَّل كمقاومة: مقاومة التوصيل أثناء الضغط، ومقاومة القطع عند التحرير. اختر «مضغوط» أو «محرَّر» وأعد تشغيل المحاكاة.',
    simulationModel: 'عنصر SPICE من النوع R (Ron أثناء الضغط، Roff عند التحرير)',
    params: {
      state: { label: 'الحالة' },
      ron: { label: 'مقاومة التوصيل', description: 'مقاومة التلامس أثناء الضغط (المفاتيح اللمسية: ⁦≤ 100 mΩ⁩).' },
      roff: { label: 'مقاومة القطع', description: 'مقاومة العزل عند التحرير (المفاتيح اللمسية: ⁦≥ 100 MΩ⁩).' },
    },
    options: {
      state: { released: 'محرَّر (مفتوح)', pressed: 'مضغوط (مغلق)' },
    },
  },
  switch_spdt: {
    name: 'مفتاح (SPDT)',
    description:
      'مفتاح تحويل أحادي القطب ثنائي الاتجاه: يتصل COM بالطرف A أو بالطرف B. يُمثَّل بمقاومتين: مقاومة التوصيل إلى الطرف المختار، ومقاومة القطع إلى الطرف الآخر. غيّر الوضع وأعد تشغيل المحاكاة.',
    simulationModel: 'عنصرا SPICE من النوع R من COM ‏(Ron إلى الطرف المختار، Roff إلى الآخر) خلف مصدر ⁦0 V⁩ يقيس تيار COM',
    params: {
      position: { label: 'الوضع' },
      ron: { label: 'مقاومة التوصيل' },
      roff: { label: 'مقاومة القطع' },
    },
    options: {
      position: { A: 'A (⁦COM–A⁩ مغلق)', B: 'B (⁦COM–B⁩ مغلق)' },
    },
  },
  seven_segment_cc: {
    name: 'شاشة سباعية المقاطع بمهبط مشترك',
    description:
      'شاشة LED سباعية المقاطع برقم واحد ⁦0.56"⁩ بمهبط مشترك: ثمانية ثنائيات LED ‏(a–g وdp) تلتقي مهابطها عند CC (الطرفان 3 و8). قُد المقطع بمستوى مرتفع عبر مقاومة، مع توصيل CC بالأرضي. كل مقطع نموذج LED عام باللون المختار.',
    simulationModel: 'ثمانية عناصر SPICE من النوع D (نموذج LED عام باللون المختار) من أطراف المقاطع إلى المهبط المشترك، خلف مصدر ⁦0 V⁩ يقيس التيار المشترك',
    params: {
      color: { label: 'اللون' },
    },
    options: {
      color: ledColors,
    },
  },
  seven_segment_ca: {
    name: 'شاشة سباعية المقاطع بمصعد مشترك',
    description:
      'شاشة LED سباعية المقاطع برقم واحد ⁦0.56"⁩ بمصعد مشترك: ثمانية ثنائيات LED ‏(a–g وdp) تلتقي مصاعدها عند CA (الطرفان 3 و8). صِل CA بالتغذية واسحب المقطع إلى المستوى المنخفض عبر مقاومة. كل مقطع نموذج LED عام باللون المختار.',
    simulationModel: 'ثمانية عناصر SPICE من النوع D (نموذج LED عام باللون المختار) من المصعد المشترك إلى أطراف المقاطع، خلف مصدر ⁦0 V⁩ يقيس التيار المشترك',
    params: {
      color: { label: 'اللون' },
    },
    options: {
      color: ledColors,
    },
  },
};
