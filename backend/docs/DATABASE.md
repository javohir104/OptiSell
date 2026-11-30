# Ma'lumotlar bazasi (PostgreSQL)

## Qanday ishlaydi

- `DATABASE_URL` berilsa, ma'lumotlar **oddiy relyatsion jadvallarda** saqlanadi: har bir kolleksiyaga bitta jadval,
  sotuv qatorlari / qaytarishlar / kirim qatorlari uchun alohida jadvallar (`sale_items`, `sale_returns`,
  `sale_return_items`, `purchase_items`), `user_id` indekslari, foreign key'lar, unique cheklovlar.
- Sxema: `src/db/migrations/*.sql`. JS maydon ↔ ustun xaritasi: `src/db/schema.js`.
  Server ishga tushganda migratsiyalarni o'zi qo'llaydi va `schema.js` bilan bazani solishtiradi: ustun yetishmasa, ishga tushmaydi.
- Ilova ma'lumotni xotirada ushlaydi (tez, sinxron servislar), Postgres esa doimiy nusxa va ishga tushishdagi haqiqat manbai.
  **Bitta so'rovning hamma o'zgarishi bitta tranzaksiyada yoziladi**: sotuv, qoldiq o'zgarishi va ombor harakati yo birga saqlanadi, yo umuman saqlanmaydi.
- O'zgartiruvchi so'rovga (POST/PATCH/DELETE) javob **COMMIT dan keyin** yuboriladi (`src/middleware/durableWrites.js`).
  Server keskin o'chsa ham "201 Created" olingan ma'lumot yo'qolmaydi.
- Baza vaqtincha o'chsa: so'rov `503 STORAGE_UNAVAILABLE` oladi, o'zgarish navbatda turadi va baza qaytganda yoziladi.
  Holatni `GET /api/health` → `storage_status` da ko'rish mumkin (`pending_writes`, `last_error`, `rejected_rows`).
- Postgres biror qatorni rad etsa (cheklov buzilgan bo'lsa), batch qatorma-qator qayta yoziladi: bitta yomon qator
  qolganlarini to'xtatib qo'ymaydi, rad etilgani logga yoziladi.
- `schema.js` bilmaydigan yoki ustun turiga to'g'ri kelmaydigan qiymat yo'qolmaydi: qatorning `extra` (JSONB) ustunida saqlanadi
  va logga ogohlantirish chiqadi. U qiymat uchun yangi migratsiyada ustun qo'shish kerak.

**Cheklov:** bitta bazaga bir vaqtda faqat **bitta** backend jarayoni yozishi mumkin (xotiradagi nusxa jarayonga tegishli).
Render'da instance sonini 1 da qoldiring.

## Eski jsonb bazadan ko'chish (avtomatik)

Eski versiya hammasini bitta `optisell_rows (collection, id, data jsonb)` jadvalida saqlardi.
Yangi versiya birinchi marta ishga tushganda:
1. migratsiyalarni qo'llaydi (yangi jadvallar yaratiladi);
2. yangi jadvallar bo'sh va `optisell_rows` bor bo'lsa, hamma qatorlarni **bitta tranzaksiyada** yangi jadvallarga ko'chiradi;
3. eski jadvalni `optisell_rows_legacy` deb qayta nomlaydi (**o'chirmaydi**: tekshirish uchun qoladi).

Logda: `Moved N rows from the old jsonb table to the relational schema`. Egasi yo'q (o'chirilgan foydalanuvchiga tegishli)
qatorlar ko'chirilmaydi, logda `[db] skipped ...` bo'lib chiqadi. Ular `optisell_rows_legacy` da qoladi.

Hammasi to'g'ri bo'lgach, bir necha haftadan keyin eski jadvalni qo'lda o'chirish mumkin: `DROP TABLE optisell_rows_legacy;`

## Buyruqlar

```bash
npm run db:migrate        # DATABASE_URL dagi bazaga migratsiyalarni qo'llash (server buni o'zi ham qiladi)
npm run db:push           # backend/data/*.json -> Postgres (baza bo'sh bo'lsa); -- --force bilan ustidan yozadi
npm test                  # 180+ test, xotirada
npm run test:pg           # hamma testlar haqiqiy Postgres'da (embedded-postgres o'zi yoqiladi)
```

`test:pg` har bir test faylini alohida sxemada ishlatadi va fayl oxirida bazadagi ma'lumotni xotiradagi bilan
to'liq solishtiradi: mapping xatosi testni yiqitadi.

## Yangi maydon qo'shish

1. `src/db/migrations/003_<nom>.sql` — `ALTER TABLE ... ADD COLUMN ...` (eski migratsiyani **tahrirlamang**).
2. `src/db/schema.js` — shu ustunni turi bilan qo'shing.
3. `npm run test:pg`.
