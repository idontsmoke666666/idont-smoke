(function (global) {
  let apiBase = "/api";

  function configure(opts = {}) {
    if (opts && typeof opts.apiBase === "string" && opts.apiBase.trim()) {
      apiBase = opts.apiBase.trim().replace(/\/$/, "");
    }
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error("กรุณาเลือกไฟล์รูปสลิป"));
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        resolve({ base64: result, mime: file.type || "image/jpeg" });
      };
      reader.onerror = () => reject(new Error("ไม่สามารถอ่านไฟล์รูปสลิปได้"));
      reader.readAsDataURL(file);
    });
  }

  async function submitTopup({ method = "qr", amount, file, slipBase64, slipMime }) {
    const cleanAmount = Math.floor(Number(amount) || 0);
    if (cleanAmount < 1) {
      throw new Error("จำนวนคอยน์ขั้นต่ำ 1 คอยน์");
    }

    let b64 = slipBase64 || "";
    let mime = slipMime || "image/jpeg";
    if (!b64 && file) {
      const encoded = await readFileAsBase64(file);
      b64 = encoded.base64;
      mime = encoded.mime;
    }

    if ((method === "qr" || method === "bank") && !b64) {
      throw new Error("กรุณาอัปโหลดรูปสลิปก่อนยืนยัน");
    }

    const res = await fetch(`${apiBase}/wallet/topup`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        method,
        amount: cleanAmount,
        slipBase64: b64,
        slipMime: mime
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || "ตรวจสอบสลิปไม่สำเร็จ");
    }
    return data;
  }

  async function submitSlipMultipart({ amount, file }) {
    if (!file) throw new Error("กรุณาแนบไฟล์รูปสลิป");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("amount", String(Math.floor(Number(amount) || 0)));

    const res = await fetch(`${apiBase}/topup/verify-slip`, {
      method: "POST",
      credentials: "include",
      body: fd
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || "ตรวจสอบสลิปไม่สำเร็จ");
    }
    return data;
  }

  global.IdsPay = {
    configure,
    readFileAsBase64,
    submitTopup,
    submitSlipMultipart
  };
})(window);
