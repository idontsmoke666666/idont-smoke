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
    pwaInstallCard: true,    // ระบบป็อปอัพติดตั้งแอป     true=เปิด | false=ปิด
    googleLogin: true,      // ระบบล็อคอินด้วย Google   true=เปิด | false=ปิด
    phoneOtpLogin: true,   // ระบบล็อคอินด้วยเบอร์มือถือ  true=เปิด | false=ปิด
    autoSlipVerify: true, // ระบบตรวจสลิปออโต้            true=เปิด | false=ปิด
    showHeroSlider: true,  // ระบบแบนด์เนอร์สไลด์กิจกรรม   true=เปิด | false=ปิด
    showStatusBadge: true  // ระบบสเตตัส (( เปิดไว้ดีที่สุด ))
  },
  pwa: {
    title: "ติดตั้งแอป Idont Smoke",
    subtitle: "IOS | Android",
    buttonText: "ติดตั้ง",
    dismissHours: 24
  },
  apiBase: "/api",
  fallbackBank: {
    bankName: "ธนาคารกสิกรไทย (KBANK)",
    bankAccount: "123-4-56789-0",
    bankAccountName: "Idont Smoke Shop",
    paypalEmail: "pay@idontsmoke.example"
  }
};