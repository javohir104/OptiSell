# Do'konlar uchun onlayn-NKM / fiskal chek talabi: OptiSell uchun xulosa

*Tayyorlangan: 2026-yil 29-noyabr. Yuridik maslahat emas: sanalar va jarima summalarini kuchga kirishdan oldin [lex.uz](https://lex.uz) va soliq.uz dagi rasmiy matn bilan solishtiring.*

## Qisqa javob

1. **Do'kon fiskal chek berishi shart.** Savdo va xizmat ko'rsatuvchi tadbirkorlar xaridor naqd yoki terminal orqali to'lasa ham **onlayn-NKM yoki virtual kassa** ishlatishi va xaridorga QR-kod hamda fiskal belgili chek berishi kerak. Elektron to'lovda elektron fiskal chek beriladi. [1]
2. **OptiSell cheki fiskal emas.** U onlayn-NKM yoki virtual kassa o'rnini bosmaydi. Davlat reyestriga kiritilgan kassalargina qonuniy hisoblanadi. [4] Biz buni landing FAQ'da va ofertaning 5-bandida ochiq yozdik.
3. **Jarimalar katta** (Soliq kodeksi, 221-modda) [1]:
   - kassasiz yoki terminalsiz savdo, chek bermaslik: **5 mln so'm**;
   - ro'yxatdan o'tmagan kassa yoki terminal: **7 mln so'm**;
   - nosoz kassa yoki boshqa shaxs nomidagi terminal: **20 mln so'm**.
4. **Markirovkalangan tovarlar.** "Asl belgisi" Data Matrix kodini sotuvda skanerlash kerak. 2026-yil 1-iyuldan bu kod onlayn-NKM chekida ko'rsatilishi shart. [2][3]

## OptiSell uchun nima degani

| Kim | Nima qiladi |
|---|---|
| **Do'kon egasi** | OptiSell bilan bir qatorda reyestrdagi onlayn-NKM yoki virtual kassani ishlatadi (masalan, Multikassa kompyuter yoki planshetga o'rnatiladi, alohida apparat kerak emas). [4] |
| **OptiSell (biz)** | O'zimiz **obuna sotamiz**, ya'ni biz ham sotuvchimiz. Click/Payme orqali obuna to'lovlarida xaridorga elektron fiskal chek ketishi kerak. Click va Payme bu chekni shakllantira oladi, chunki ular soliq tizimiga integratsiya qilingan. [5] **Kamron** ulashda merchant sozlamalarida fiskalizatsiyani yoqishi va har bir tarif uchun MXIK (IKPU) kodini ko'rsatishi kerak. Bu bandni Click/Payme hujjatlari bilan tekshirish lozim. |

## Tavsiya (bosqichma-bosqich)

1. **Hozir (bajarildi):** landing FAQ va ofertada "OptiSell cheki fiskal emas" deb ochiq yozish. Bu noto'g'ri va'da hamda javobgarlik xavfini oldini oladi.
2. **Yaqin muddat:** reyestrdagi virtual kassa bilan integratsiya. Multikassa'ning "MoySklad" bilan tayyor integratsiyasi bor: nomenklatura, narx va sotuvlar avtomatik sinxronlanadi. [4] Biz uchun ham shu yo'l eng tezi: OptiSell'da sotuv bo'lganda virtual kassa API'si orqali fiskal chek chiqariladi. Avval Multikassa, Rahmat yoki boshqa provayderdan API hujjatini so'rash kerak.
3. **Uzoq muddat:** OFD bilan to'g'ridan-to'g'ri integratsiya yoki marketpleys reyestriga kirish. Bu ko'proq vaqt va hujjat talab qiladi.
4. **Markirovka:** shtrix-kod skaneri (Ismoil) Data Matrix kodni ham o'qib, sotuv qatorida saqlasin. Bu 2-bosqichdagi kassa integratsiyasi uchun kerak bo'ladi.

## Qo'shimcha: shaxsiy ma'lumotlar qayerda saqlanadi (5-task, hosting uchun)

- "Shaxsga doir ma'lumotlar to'g'risida"gi qonunning 27-1-moddasi 2021-yildan barcha ma'lumotni O'zbekistondagi serverlarda saqlashni talab qilardi. **2026-yil 27-martdan** bu talab faqat biometrik va genetik ma'lumotlar hamda aloqa operatorlari abonentlari ma'lumotlariga tegishli. Boshqa ma'lumotlarni himoyasi yetarli deb topilgan davlatlarda saqlash mumkin. [6][7]
- 2026-yil 29-iyulda Vazirlar Mahkamasi 49 ta davlat ro'yxatini tasdiqladi. Unda **AQSh, Germaniya, Niderlandiya, Irlandiya va Singapur** bor. [8] Demak Render, Vercel, Neon yoki Supabase serverlari (AQSh/Yevropa) qonunga zid emas. Chegaradan tashqariga uzatishda ma'lumot sizib chiqsa, vakolatli organga **24 soat** ichida xabar berish shart. [8]
- OptiSell biometrik ma'lumot yig'maydi, shuning uchun lokalizatsiya majburiyati bizga tushmaydi. Maxfiylik siyosatida (5-band) shunday yozildi.

## Manbalar

1. [Tax Committee: Online cash register usage is mandatory! — One.uz, 2026-01-03](https://one.uz/en/news/uzbekistan/29126-tax-committee-online-cash-register-usage-is-mandatory.html)
2. [Tax Committee Explains Rules for Selling Labelled Goods — UzDaily](https://www.uzdaily.uz/en/tax-committee-explains-rules-for-selling-labelled-goods/)
3. [New requirements established for the sale of marked products — Zamin.uz](https://zamin.uz/en/economy/220721-new-requirements-established-for-the-sale-of-marked-products.html)
4. [Multikassa ilovasi — Poster](https://joinposter.com/en/applications/multikassa); [Multikassa va MoySklad — Spot.uz, 2024](https://www.spot.uz/ru/2024/04/23/multikassa-moysklad/); [Onlayn-NKM modelini tanlash — Soliq qo'mitasi](https://gov.uz/ru/soliq/news/view/19560)
5. [Payme/Click orqali to'lovda onlayn-NKM cheki kerakmi — buxgalter.uz](https://buxgalter.uz/publish/doc/text183145_nujno_li_vydavat_chek_onlayn-kkt_esli_klienty_oplachivayut_cherez_platejnye_sistemy1); [2022-yilgi fiskalizatsiya talabi — Kun.uz](https://kun.uz/en/news/2022/11/01/peoples-ability-to-make-payments-via-qr-code-limited-due-to-new-requirement-of-stc)
6. [Uzbekistan amends personal data law — Daryo, 2026-03-29](https://daryo.uz/en/2026/03/29/uzbekistan-amends-personal-data-law-for-domestic-storage-and-regulated-foreign-processing/)
7. [Ba'zi shaxsiy ma'lumotlarni chet elda saqlashga ruxsat berildi — Kun.uz, 2026-03-28](https://kun.uz/ru/news/2026/03/28/xraneniye-nekotoryx-personalnyx-dannyx-za-predelami-uzbekistana-razresheno)
8. [Davlatlar ro'yxati — Spot.uz, 2026-08-04](https://www.spot.uz/ru/2026/08/04/personal-data-abroad/) (hujjat: lex.uz/ru/docs/8369688)
