/**
 * Legal pages: /oferta (public offer), /privacy (privacy policy), /terms (terms of use). Uzbek and Russian.
 *
 * DRAFT: written from the product's real behaviour, NOT reviewed by a lawyer yet. Before going live:
 *   1. fill in COMPANY (legal name, STIR/INN, address, bank details);
 *   2. have a lawyer check the texts (especially refunds and liability);
 *   3. bump UPDATED when the text changes (users accept the version in force when they sign up).
 */
import { SUPPORT } from '../config/support';

export const UPDATED = '2026-11-29';

export const COMPANY = {
  name: '[YURIDIK SHAXS / YaTT NOMI]',
  stir: '[STIR]',
  address: '[YURIDIK MANZIL]',
  bank: '[BANK REKVIZITLARI: h/r, bank, MFO]',
  email: 'support@optisell.uz',
  phone: SUPPORT.phone,
  telegram: `@${SUPPORT.telegram}`,
  site: 'https://optisell.uz',
};

const C = COMPANY;

export const LEGAL = {
  oferta: {
    uz: {
      title: 'Ommaviy oferta',
      sections: [
        ['1. Umumiy qoidalar', [
          `Ushbu hujjat ${C.name} (keyingi o'rinlarda «Ijrochi») tomonidan OptiSell xizmatidan (${C.site}, app.optisell.uz va Telegram Mini App) foydalanish shartlari bo'yicha ommaviy oferta hisoblanadi va O'zbekiston Respublikasi Fuqarolik kodeksining ommaviy oferta to'g'risidagi qoidalariga muvofiq tuzilgan.`,
          "Ro'yxatdan o'tish (shu jumladan Google yoki Telegram orqali) yoki tarif uchun to'lov qilish ushbu ofertani to'liq va so'zsiz qabul qilish (aksept) hisoblanadi. Aksept qilgan shaxs keyingi o'rinlarda «Foydalanuvchi» deb ataladi.",
        ]],
        ['2. Shartnoma predmeti', [
          "Ijrochi Foydalanuvchiga internet orqali OptiSell dasturiy xizmatidan (ombor, sotuv, nasiya, xarajat, hisobot va boshqa modullar) tanlangan tarif doirasida foydalanish huquqini beradi.",
          "Xizmat «boricha» (as is) taqdim etiladi. Ijrochi xizmatni yaxshilash maqsadida uning funksiyalarini o'zgartirishi mumkin.",
        ]],
        ['3. Tariflar va to\'lov', [
          "Tariflar, ularning narxi va cheklovlari saytda va ilovaning «Tarif» bo'limida e'lon qilinadi. Har bir yangi akkauntga bir marta 1 oylik bepul Pro davri beriladi.",
          "To'lov oldindan, Click yoki Payme orqali so'mda amalga oshiriladi. To'langan muddat tugagach tarif avtomatik uzaytirilmaydi va akkaunt bepul tarifga o'tadi; ma'lumotlar o'chirilmaydi.",
          "Narxlar o'zgarsa, yangi narx keyingi to'lovdan boshlab qo'llaniladi; allaqachon to'langan muddat o'zgarmaydi.",
        ]],
        ['4. Pulni qaytarish', [
          "Agar to'lovdan keyin 3 kalendar kuni ichida murojaat qilinsa va xizmatning pullik imkoniyatlaridan foydalanilmagan bo'lsa, to'lov to'liq qaytariladi. Boshqa hollarda qaytarish O'zbekiston qonunchiligiga muvofiq ko'rib chiqiladi.",
          `Murojaat: ${C.email} yoki ${C.telegram}.`,
        ]],
        ['5. Fiskal kassa haqida', [
          "OptiSell chiqaradigan chek fiskal chek emas va onlayn-NKM yoki virtual kassa o'rnini bosmaydi. Soliq qonunchiligi talab qilgan hollarda onlayn-NKM yoki virtual kassadan foydalanish va xaridorga fiskal chek berish majburiyati Foydalanuvchining zimmasida.",
        ]],
        ['6. Tomonlarning majburiyatlari', [
          "Ijrochi: xizmatning ishlashini ta'minlashga harakat qiladi, ma'lumotlarning muntazam zaxira nusxasini oladi, Foydalanuvchi ma'lumotlarini maxfiylik siyosatiga muvofiq himoya qiladi.",
          "Foydalanuvchi: to'g'ri ma'lumot kiritadi, parol va sotuvchi akkauntlarining xavfsizligi uchun javob beradi, xizmatdan qonunga zid maqsadda foydalanmaydi.",
        ]],
        ['7. Javobgarlik', [
          "Ijrochi Foydalanuvchi kiritgan ma'lumotlarning to'g'riligi, Foydalanuvchining soliq va buxgalteriya majburiyatlari, shuningdek internet, hosting yoki to'lov tizimlaridagi uzilishlar uchun javob bermaydi.",
          "Ijrochining har qanday holatdagi javobgarligi Foydalanuvchi oxirgi 3 oyda xizmat uchun to'lagan summa bilan cheklanadi.",
        ]],
        ['8. Muddat va bekor qilish', [
          "Oferta aksept qilingan paytdan boshlab amal qiladi. Foydalanuvchi istalgan vaqtda akkauntini o'chirishni so'rab xizmatdan voz kechishi mumkin.",
          "Ijrochi ofertani o'zgartirishi mumkin; yangi tahrir saytda e'lon qilingan kundan kuchga kiradi. Xizmatdan foydalanishni davom ettirish yangi tahrirni qabul qilish hisoblanadi.",
        ]],
        ['9. Nizolar', [
          "Nizolar avval muzokara yo'li bilan hal qilinadi (javob muddati 10 ish kuni). Kelishuvga erishilmasa, nizo O'zbekiston Respublikasi qonunchiligiga muvofiq sudda ko'riladi.",
        ]],
        ['10. Ijrochi rekvizitlari', [
          `${C.name}, STIR: ${C.stir}`,
          `Manzil: ${C.address}`,
          C.bank,
          `Aloqa: ${C.email}, ${C.phone}, Telegram ${C.telegram}`,
        ]],
      ],
    },
    ru: {
      title: 'Публичная оферта',
      sections: [
        ['1. Общие положения', [
          `Настоящий документ является публичной офертой ${C.name} (далее — «Исполнитель») об использовании сервиса OptiSell (${C.site}, app.optisell.uz и Telegram Mini App) и составлен в соответствии с положениями Гражданского кодекса Республики Узбекистан о публичной оферте.`,
          'Регистрация (в том числе через Google или Telegram) или оплата тарифа означает полное и безоговорочное принятие (акцепт) настоящей оферты. Лицо, принявшее оферту, далее — «Пользователь».',
        ]],
        ['2. Предмет', [
          'Исполнитель предоставляет Пользователю через интернет право пользоваться сервисом OptiSell (склад, продажи, насия, расходы, отчёты и другие модули) в рамках выбранного тарифа.',
          'Сервис предоставляется «как есть». Исполнитель может изменять функции сервиса для его улучшения.',
        ]],
        ['3. Тарифы и оплата', [
          'Тарифы, их цены и ограничения публикуются на сайте и в разделе «Тариф» приложения. Каждый новый аккаунт один раз получает 1 месяц тарифа Pro бесплатно.',
          'Оплата производится заранее, в сумах, через Click или Payme. По окончании оплаченного срока тариф не продлевается автоматически, аккаунт переходит на бесплатный тариф; данные не удаляются.',
          'Изменение цен применяется со следующей оплаты; уже оплаченный срок не меняется.',
        ]],
        ['4. Возврат средств', [
          'Если обращение поступило в течение 3 календарных дней после оплаты и платные возможности не использовались, оплата возвращается полностью. В остальных случаях возврат рассматривается по законодательству Республики Узбекистан.',
          `Обращения: ${C.email} или ${C.telegram}.`,
        ]],
        ['5. О фискальной кассе', [
          'Чек, который печатает OptiSell, не является фискальным и не заменяет онлайн-ККМ или виртуальную кассу. Обязанность применять онлайн-ККМ или виртуальную кассу и выдавать покупателю фискальный чек в случаях, предусмотренных налоговым законодательством, лежит на Пользователе.',
        ]],
        ['6. Обязанности сторон', [
          'Исполнитель: обеспечивает работу сервиса, регулярно делает резервные копии данных, защищает данные Пользователя согласно политике конфиденциальности.',
          'Пользователь: вводит достоверные данные, отвечает за безопасность пароля и аккаунтов продавцов, не использует сервис в противоправных целях.',
        ]],
        ['7. Ответственность', [
          'Исполнитель не отвечает за достоверность данных, введённых Пользователем, за налоговые и бухгалтерские обязанности Пользователя, а также за сбои интернета, хостинга или платёжных систем.',
          'Ответственность Исполнителя в любом случае ограничена суммой, уплаченной Пользователем за сервис за последние 3 месяца.',
        ]],
        ['8. Срок и расторжение', [
          'Оферта действует с момента акцепта. Пользователь может в любой момент отказаться от сервиса, запросив удаление аккаунта.',
          'Исполнитель может изменять оферту; новая редакция вступает в силу со дня публикации на сайте. Продолжение использования сервиса означает согласие с новой редакцией.',
        ]],
        ['9. Споры', [
          'Споры решаются путём переговоров (срок ответа — 10 рабочих дней). При недостижении согласия спор рассматривается в суде по законодательству Республики Узбекистан.',
        ]],
        ['10. Реквизиты Исполнителя', [
          `${C.name}, ИНН: ${C.stir}`,
          `Адрес: ${C.address}`,
          C.bank,
          `Связь: ${C.email}, ${C.phone}, Telegram ${C.telegram}`,
        ]],
      ],
    },
  },

  privacy: {
    uz: {
      title: 'Maxfiylik siyosati',
      sections: [
        ['1. Kim ma\'lumotlarni qayta ishlaydi', [
          `Operator: ${C.name} (STIR ${C.stir}). Siyosat «Shaxsga doir ma'lumotlar to'g'risida»gi O'zbekiston Respublikasi Qonuniga muvofiq tuzilgan. Ro'yxatdan o'tib, siz ma'lumotlaringizni shu siyosat bo'yicha qayta ishlashga rozilik bildirasiz.`,
        ]],
        ['2. Qanday ma\'lumotlar yig\'iladi', [
          "Akkaunt: ism, familiya, email, telefon (ixtiyoriy), do'kon nomi, parol (faqat shifrlangan xesh ko'rinishida), Google orqali kirsangiz Google akkaunt identifikatori va rasmi.",
          "Do'kon ma'lumotlari: mahsulotlar, narxlar, qoldiqlar, sotuvlar, xarajatlar, mijozlar (nasiya) va yetkazib beruvchilar, do'kon xaritadagi joylashuvi.",
          "Telegram: botni ulaganingizda chat identifikatori va tili.",
          "Texnik: IP manzil, brauzer turi, ochilgan sahifalar (xizmat statistikasi uchun), qurilmada saqlanadigan sozlamalar (til, mavzu, oflayn sotuvlar navbati).",
          "To'lovlar: tarif, summa, sana va to'lov tizimi (Click/Payme). Karta ma'lumotlari bizga kelmaydi — ularni to'lov tizimi qayta ishlaydi.",
        ]],
        ['3. Nima uchun', [
          "Xizmatni ko'rsatish, akkauntni himoya qilish, parolni tiklash, to'lovlarni hisobga olish, kunlik hisobot va ogohlantirishlarni yuborish, xizmatni yaxshilash va qonun talablarini bajarish uchun.",
          "Ma'lumotlaringiz sotilmaydi va reklama uchun uchinchi shaxslarga berilmaydi.",
        ]],
        ['4. Kimga beriladi', [
          "Faqat xizmat ishlashi uchun zarur hamkorlarga: hosting provayderlari (server va ma'lumotlar bazasi), Click va Payme (to'lov), Google (Google orqali kirish, xarita), Telegram (bot xabarlari), email-xizmat provayderi (parol tiklash xatlari), sayt statistikasi xizmati (agar yoqilgan bo'lsa).",
          "Davlat organlariga — faqat qonunda belgilangan hollarda.",
        ]],
        ['5. Qayerda saqlanadi', [
          "Ma'lumotlar hosting provayderlarining serverlarida saqlanishi mumkin, jumladan O'zbekiston tashqarisida — Vazirlar Mahkamasi tasdiqlagan, shaxsga doir ma'lumotlarni yetarli darajada himoya qiluvchi davlatlarda. Biometrik ma'lumotlar yig'ilmaydi.",
          "Ma'lumotlar akkaunt faol bo'lgan davrda va u o'chirilgandan keyin qonunda talab qilingan muddatgacha saqlanadi; zaxira nusxalar 14 kungacha saqlanadi.",
        ]],
        ['6. Himoya', [
          "HTTPS orqali shifrlangan ulanish, parollar bcrypt xeshida, rollar bo'yicha kirish (sotuvchi tannarx va foydani ko'rmaydi), muntazam zaxira nusxalar. Ma'lumot sizib chiqsa, qonunda belgilangan muddatda vakolatli organ va foydalanuvchilarga xabar beriladi.",
        ]],
        ['7. Sizning huquqlaringiz', [
          `Ma'lumotlaringizni ko'rish, tuzatish, Excel'ga yuklab olish, o'chirishni talab qilish va rozilikni qaytarib olish huquqiga egasiz. Murojaat: ${C.email} yoki ${C.telegram}. Javob 10 ish kuni ichida beriladi.`,
        ]],
        ['8. O\'zgarishlar', [
          "Siyosat yangilanganda yangi tahrir shu sahifada e'lon qilinadi va sanasi o'zgaradi.",
        ]],
      ],
    },
    ru: {
      title: 'Политика конфиденциальности',
      sections: [
        ['1. Кто обрабатывает данные', [
          `Оператор: ${C.name} (ИНН ${C.stir}). Политика составлена в соответствии с Законом Республики Узбекистан «О персональных данных». Регистрируясь, вы даёте согласие на обработку данных по этой политике.`,
        ]],
        ['2. Какие данные собираются', [
          'Аккаунт: имя, фамилия, email, телефон (по желанию), название магазина, пароль (только в виде зашифрованного хеша), при входе через Google — идентификатор и фото Google-аккаунта.',
          'Данные магазина: товары, цены, остатки, продажи, расходы, клиенты (насия) и поставщики, расположение магазина на карте.',
          'Telegram: идентификатор чата и язык при подключении бота.',
          'Технические: IP-адрес, тип браузера, открытые страницы (для статистики сервиса), настройки на устройстве (язык, тема, очередь офлайн-продаж).',
          'Платежи: тариф, сумма, дата и платёжная система (Click/Payme). Данные карт к нам не поступают — их обрабатывает платёжная система.',
        ]],
        ['3. Для чего', [
          'Для оказания услуги, защиты аккаунта, восстановления пароля, учёта платежей, отправки ежедневных отчётов и уведомлений, улучшения сервиса и выполнения требований закона.',
          'Ваши данные не продаются и не передаются третьим лицам для рекламы.',
        ]],
        ['4. Кому передаются', [
          'Только партнёрам, необходимым для работы сервиса: хостинг-провайдеры (серверы и база данных), Click и Payme (оплата), Google (вход через Google, карта), Telegram (сообщения бота), почтовый провайдер (письма восстановления пароля), сервис веб-аналитики (если включён).',
          'Государственным органам — только в случаях, предусмотренных законом.',
        ]],
        ['5. Где хранятся', [
          'Данные могут храниться на серверах хостинг-провайдеров, в том числе за пределами Узбекистана — в странах, признанных Кабинетом Министров обеспечивающими адекватную защиту персональных данных. Биометрические данные не собираются.',
          'Данные хранятся, пока аккаунт активен, и после его удаления — в течение срока, установленного законом; резервные копии хранятся до 14 дней.',
        ]],
        ['6. Защита', [
          'Шифрованное соединение HTTPS, пароли в виде bcrypt-хеша, доступ по ролям (продавец не видит себестоимость и прибыль), регулярные резервные копии. При утечке данных уполномоченный орган и пользователи уведомляются в сроки, установленные законом.',
        ]],
        ['7. Ваши права', [
          `Вы вправе получить, исправить, выгрузить в Excel свои данные, потребовать их удаления и отозвать согласие. Обращения: ${C.email} или ${C.telegram}. Ответ — в течение 10 рабочих дней.`,
        ]],
        ['8. Изменения', [
          'При обновлении политики новая редакция публикуется на этой странице с новой датой.',
        ]],
      ],
    },
  },

  terms: {
    uz: {
      title: 'Foydalanish shartlari',
      sections: [
        ['1. Akkaunt', [
          "Bitta akkaunt — bitta do'kon (biznes). Ro'yxatdan o'tish uchun 16 yoshdan katta bo'lish va to'g'ri email ko'rsatish kerak.",
          "Parolni hech kimga bermang. Sotuvchilar uchun alohida sotuvchi akkauntlarini yarating; ularning harakatlari uchun do'kon egasi javob beradi.",
        ]],
        ['2. Ruxsat etilmaydi', [
          "Qonun bilan taqiqlangan tovarlar savdosini yuritish, boshqa foydalanuvchilarning ma'lumotlariga kirishga urinish, xizmatni buzish, ortiqcha yuklash yoki avtomatlashtirilgan usulda ommaviy so'rovlar yuborish, bonus va referal tizimini soxta akkauntlar yoki soxta sotuvlar bilan aldash.",
          "Bunday holatlarda akkaunt ogohlantirishsiz bloklanishi va bonus ballari bekor qilinishi mumkin.",
        ]],
        ['3. Ma\'lumotlaringiz', [
          "Siz kiritgan do'kon ma'lumotlari sizga tegishli. Ularni istalgan vaqtda Excel'ga yuklab olishingiz mumkin. Biz ular ustida faqat xizmatni ko'rsatish uchun ishlaymiz.",
        ]],
        ['4. Xizmatning ishlashi', [
          "Biz xizmat uzluksiz ishlashiga harakat qilamiz, lekin texnik ishlar va kutilmagan uzilishlar bo'lishi mumkin. Internet bo'lmaganda sotuvlar qurilmada saqlanadi va aloqa tiklanganda yuboriladi.",
          "OptiSell chiqaradigan chek fiskal chek emas (batafsil — Ommaviy oferta, 5-band).",
        ]],
        ['5. Yakunlash', [
          `Akkauntni o'chirish uchun ${C.email} yoki ${C.telegram} ga yozing. Pullik tarif bo'yicha shartlar Ommaviy ofertada.`,
        ]],
      ],
    },
    ru: {
      title: 'Условия использования',
      sections: [
        ['1. Аккаунт', [
          'Один аккаунт — один магазин (бизнес). Для регистрации нужно быть старше 16 лет и указать действующий email.',
          'Не передавайте пароль. Для продавцов создавайте отдельные аккаунты продавцов; за их действия отвечает владелец магазина.',
        ]],
        ['2. Запрещено', [
          'Торговать товарами, запрещёнными законом, пытаться получить доступ к данным других пользователей, нарушать работу сервиса, перегружать его или отправлять массовые автоматические запросы, обманывать бонусную и реферальную систему фиктивными аккаунтами или продажами.',
          'В таких случаях аккаунт может быть заблокирован без предупреждения, а бонусные баллы аннулированы.',
        ]],
        ['3. Ваши данные', [
          'Введённые вами данные магазина принадлежат вам. Их можно в любой момент выгрузить в Excel. Мы обрабатываем их только для оказания услуги.',
        ]],
        ['4. Работа сервиса', [
          'Мы стремимся к бесперебойной работе, но возможны технические работы и непредвиденные сбои. Без интернета продажи сохраняются на устройстве и отправляются при восстановлении связи.',
          'Чек OptiSell не является фискальным (подробнее — Публичная оферта, п. 5).',
        ]],
        ['5. Прекращение', [
          `Для удаления аккаунта напишите на ${C.email} или ${C.telegram}. Условия платных тарифов — в Публичной оферте.`,
        ]],
      ],
    },
  },
};

export { LEGAL_PATHS } from './paths';
