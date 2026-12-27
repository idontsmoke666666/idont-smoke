window.IDONT_CONFIG = {
  brand: {
    name: "Idont Smoke",
    subtitle: "Vape Store",
    shortCode: "IS",
    logo: "img/logo.png",
    contact: "@idontsmoke"
  },
  theme: {
    primary: "#8b68c7",
    primaryDark: "#6f4eb0",
    primarySoft: "#efe9fa",
    bg: "#f4f2f8",
    surface: "#ffffff"
  },
  features: {
    pwaInstallCard: true,
    googleLogin: true,
    phoneOtpLogin: true,
    autoSlipVerify: true,
    showHeroSlider: true,
    showStatusBadge: true
  },
  pwa: {
    title: "ติดตั้งแอป Idont Smoke",
    subtitle: "IOS | Android",
    buttonText: "ติดตั้ง",
    dismissHours: 24
  },
  apiBase: "/api",
  fallbackBank: {
    bankName: "ธนาคารไทยพานิช (SCB)",
    bankAccount: "444-0-67899-6",
    bankAccountName: "ธนา",
    paypalEmail: "pay@idontsmoke.example"
  }
};

window.IDS_CONFIG = {
  apiBase: "/api",
  currencyUnit: "คอยน์",
  shipIncludedLabel: "รวมค่าส่งแล้ว",
  defaults: {
    storeOpen: true,
    maintenanceMessage: "ระบบกำลังปรับปรุงชั่วคราว ขออภัยในความไม่สะดวก",
    shipIncludedLabel: "รวมค่าส่งแล้ว",
    shipDiscountMinQty: 2,
    shipDiscountAmount: 20,
    wholesaleMinQty: 10
  },
  calcCartSummary(items, settings = {}) {
    const safeItems = Array.isArray(items) ? items : [];
    const totalQty = safeItems.reduce((sum, it) => sum + Math.max(1, Number(it.qty) || 1), 0);
    const subtotal = safeItems.reduce(
      (sum, it) => sum + (Math.max(0, Number(it.price) || 0) * Math.max(1, Number(it.qty) || 1)),
      0
    );
    const minQty = Math.max(0, Number(settings.shipDiscountMinQty ?? this.defaults.shipDiscountMinQty) || 0);
    const discAmt = Math.max(0, Number(settings.shipDiscountAmount ?? this.defaults.shipDiscountAmount) || 0);
    const discount = (minQty > 0 && discAmt > 0 && totalQty >= minQty) ? Math.min(subtotal, discAmt) : 0;
    return {
      totalQty,
      subtotal,
      discount,
      total: Math.max(0, subtotal - discount),
      shipIncludedLabel: settings.shipIncludedLabel || this.defaults.shipIncludedLabel
    };
  }
};
