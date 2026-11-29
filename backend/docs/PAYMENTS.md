# Click va Payme: ulash, sandbox sinovi, merchant hujjatlari

Kod: `src/services/payments/click.js`, `src/services/payments/payme.js`, marshrutlar `src/routes/payments.routes.js`.
Testlar: `tests/payments-sandbox.test.js` (sandbox ssenariylari bosqichma-bosqich), `tests/billing.test.js`.

## 1. Callback manzillari (kabinetga kiritiladi)

| Provayder | Nima | Manzil |
|---|---|---|
| Payme | Endpoint URL | `https://<API>/api/payments/payme` |
| Click | Prepare URL | `https://<API>/api/payments/click/prepare` |
| Click | Complete URL | `https://<API>/api/payments/click/complete` |

Faqat **HTTPS**. `<API>` — backend manzili (masalan Render domeni).

## 2. `.env` sozlamalari

```
PAYMENTS_ENABLED=true
PAYMENTS_RETURN_URL=https://<frontend>/billing
PAYMENTS_TEST_MODE=false          # serverda HECH QACHON true emas

CLICK_SERVICE_ID=...   CLICK_MERCHANT_ID=...   CLICK_SECRET_KEY=...
PAYME_MERCHANT_ID=...  PAYME_KEY=...           PAYME_TEST=true   # sandbox paytida true
```

Payme sandbox paytida `PAYME_KEY` = kabinetdagi **TEST KEY**, `PAYME_TEST=true` (checkout `checkout.test.paycom.uz` ga ochiladi).
Ishga tushirishda `PAYME_KEY` = asosiy kalit va `PAYME_TEST=false`.

## 3. Avval o'zimizda sinash (sandbox'dan oldin)

Server ishlab turganda (lokal yoki staging), **test akkaunt** bilan:

```bash
cd backend
npm run payments:sandbox -- payme --url https://<API> --email test@... --password '...'
npm run payments:sandbox -- click --url https://<API> --email test@... --password '...'
```

Skript Payme sandbox'ining barcha qadamlarini (noto'g'ri ma'lumotlar, 1- va 2-ssenariy) va Click'ning
Prepare/Complete xato kodlarini ishlatib ko'radi, har qadamga `OK`/`FAIL` chiqaradi.
Diqqat: skript to'lovni bajaradi va (Payme'da) qaytaradi. Haqiqiy do'kon akkauntida ishlatmang.

Avtomatik testlar: `npm test -- tests/payments-sandbox.test.js`.

## 4. Payme sandbox (rasmiy)

Manba: https://developer.help.paycom.uz/pesochnitsa

1. merchant.paycom.uz (Payme Business) → kassa → **Endpoint URL** ni kiriting, **TEST KEY** ni oling → `.env`.
2. test.paycom.uz da sinovni boshlang. Tartib:
   - **Noto'g'ri ma'lumotlar:** noto'g'ri avtorizatsiya → `-32504`; noto'g'ri summa → `-31001`;
     mavjud bo'lmagan hisob → `-31050..-31099`.
   - **1-ssenariy** — tasdiqlanmagan tranzaksiyani yaratish va bekor qilish:
     CheckPerform → `allow: true`; Create (takroriy so'rov ham shu javobni oladi); shu buyurtmaga **yangi** tranzaksiya → `-31008`;
     Check; Cancel → `state -1`.
   - **2-ssenariy** — yaratish, tasdiqlash (Perform) va tasdiqlangan tranzaksiyani bekor qilish:
     Perform → `state 2`; Cancel → `state -2` (pul qaytarildi: tarif oylari va bonus ballari qaytarib olinadi).
   - Create / Perform / Cancel ikki marta yuboriladi, ikkinchi javob birinchisi bilan bir xil bo'lishi kerak.
3. Har bir qadam o'tgach, kabinetda "Ishga tushirish" (production) so'raladi.

Bizda amalga oshirilgan metodlar: `CheckPerformTransaction`, `CreateTransaction`, `PerformTransaction`,
`CancelTransaction`, `CheckTransaction`, `GetStatement`. Protokol xatolari: `-32700` (buzuq JSON), `-32300` (POST emas),
`-32600` (noto'g'ri so'rov), `-32601` (metod yo'q), `-32504` (avtorizatsiya). Hamma javoblar HTTP 200.
12 soatda bajarilmagan tranzaksiya `reason 4` bilan bekor qilinadi.

`SetFiscalData` (fiskal chek ma'lumoti) **qilinmagan**. Agar Payme kassaga fiskallashtirishni yoqsa, kerak bo'ladi.

## 5. Click sandbox

1. merchant.click.uz → xizmat (service) sozlamalari → **Prepare URL** va **Complete URL** ni kiriting.
   `service_id`, `merchant_id`, `secret_key` → `.env`.
2. Click bergan test vositasi (emulator) bilan Prepare va Complete ssenariylarini o'tkazing.
   Bizning javoblar: `0` muvaffaqiyat; `-1` imzo xato; `-2` summa xato (tiyingacha aniq tekshiriladi);
   `-3` action xato; `-4` allaqachon to'langan; `-5` buyurtma topilmadi; `-6` tranzaksiya topilmadi
   (Prepare bo'lmagan yoki boshqa `click_trans_id`); `-8` so'rovda maydon yetishmaydi yoki boshqa `service_id`;
   `-9` bekor qilingan (Complete `error < 0` bilan kelganda buyurtma bekor qilinadi).
3. Click emulatorining ssenariylar ro'yxatini o'qib bo'lmadi (docs.click.uz sahifalari yopiq). Shuning uchun Click kutayotgan
   kodlarni haqiqiy emulator bilan bir marta solishtirish kerak.

## 6. Ishonchlilik

- To'lov callback'i (Payme `PerformTransaction`, Click `complete` va h.k.) javobi **bazaga COMMIT bo'lgandan keyingina** yuboriladi
  (`src/middleware/durableWrites.js`). Baza 10 soniyada javob bermasa, `503` qaytadi va provayder qayta yuboradi.
  Barcha handlerlar idempotent: qayta yuborilgan so'rov ikki marta to'lov qilmaydi.
- Tarif muddati, bonus ballari va to'lov holati bitta tranzaksiyada saqlanadi.

## 7. Merchant uchun kerakli hujjatlar (tayyorlash ro'yxati)

> Bu ro'yxat O'zbekistondagi internet-ekvayring uchun odatda so'raladigan narsalar. Aniq ro'yxat va shakllarni
> **Payme Business va Click menejeridan so'rab tasdiqlang**: rasmiy talablar sahifasini topa olmadim.

**Kompaniya hujjatlari (MChJ yoki YaTT)**
- [ ] Davlat ro'yxatidan o'tganlik guvohnomasi (yoki my.gov.uz / birdarcha ko'chirmasi)
- [ ] STIR (INN), OKED (faoliyat turi kodi: dasturiy ta'minot / SaaS)
- [ ] Bank rekvizitlari: hisob raqami, bank, MFO
- [ ] Rahbar pasporti nusxasi va rahbarni tayinlash hujjati (MChJ uchun buyruq yoki bayonnoma); YaTT uchun egasining pasporti
- [ ] Ustav (MChJ uchun)
- [ ] Imzolangan shartnoma yoki ofertaga rozilik (provayder beradi), ariza shakli
- [ ] Aloqa uchun telefon, email va mas'ul shaxs

**Sayt talablari (tekshiruvdan o'tish uchun)**
- [ ] Ommaviy oferta (xizmat shartlari): OptiSell obunasi nima, narxi, muddati
- [ ] Tariflar va narxlar so'mda, ochiq sahifada (`/` landing va `/billing`)
- [ ] Pulni qaytarish tartibi (refund policy)
- [ ] Maxfiylik siyosati (shaxsiy ma'lumotlar)
- [ ] Kompaniya rekvizitlari va kontaktlar saytda: nomi, STIR, manzil, telefon, email
- [ ] To'lov tugmalari yonida Click / Payme logotiplari
- [ ] Sayt HTTPS da, domen kompaniya nomiga yoki tasdiqlanadigan bo'lishi

**Texnik ma'lumotlar (kabinetga)**
- [ ] Callback URL lari (1-bo'lim)
- [ ] Sinov uchun akkaunt (agar provayder saytni tekshirmoqchi bo'lsa)
- [ ] Mahsulot/xizmat tavsifi va IKPU (MXIK) kodi: fiskal chek uchun kerak bo'lishi mumkin

Hozir loyihada **yo'q** (yuristdan tayyorlatish kerak): oferta, qaytarish tartibi, maxfiylik siyosati sahifalari.
