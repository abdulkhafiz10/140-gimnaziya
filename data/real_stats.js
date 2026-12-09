// РЕАЛЬНЫЕ ДАННЫЕ с источниками. Собрано 09.12.2026.
window.REAL = {
  // Бюро национальной статистики (БНС): «Численность населения РК по полу и отдельным возрастным группам»
  // на начало года, лист «г. Алматы». Файлы: stat.gov.kz/api/iblock/element/37293 (2023), 178029 (2024), 336991 (2025).
  population: {
    source: "БНС РК, численность населения по полу и возрастным группам на начало года",
    url: "https://stat.gov.kz/ru/industries/social-statistics/demography/publications/281562/",
    // [население всего, дети 0–15]
    "город Алматы":  { 2023: [2161901, 592124], 2024: [2228675, 606397], 2025: [2292055, 614487] },
    "Алмалинский":   { 2023: [262555, 58784],   2024: [266077, 58921],   2025: [269533, 58665] },
    "Алатауский":    { 2023: [354915, 115516],  2024: [369998, 120188],  2025: [384886, 123469] },
    "Ауэзовский":    { 2023: [354712, 101942],  2024: [358132, 101602],  2025: [358637, 99000] },
    "Бостандыкский": { 2023: [319171, 75328],   2024: [328788, 76547],   2025: [338538, 77746] },
    "Жетысуский":    { 2023: [195796, 54379],   2024: [198519, 54488],   2025: [200067, 53301] },
    "Медеуский":     { 2023: [241295, 62548],   2024: [247366, 63203],   2025: [251873, 62895] },
    "Наурызбайский": { 2023: [181375, 52017],   2024: [200501, 58153],   2025: [222325, 65494] },
    "Турксибский":   { 2023: [252082, 71610],   2024: [259294, 73295],   2025: [266196, 73917] }
  },
  // Население города на начало года (demoscope / БНС, через ru.wikipedia «Население Алма-Аты»; 2024–2025 — БНС)
  cityPopulation: { 2019: 1854570, 2020: 1916822, 2021: 1977011, 2022: 2101485, 2023: 2161901, 2024: 2228675, 2025: 2292055 },
  // Школьники и дефицит мест: официальные заявления акимата и управления образования
  students: [
    { year: "2024/25", value: 308519, note: "детей в школах в новом учебном году (гос.)", src: "inbusiness.kz, 23.08.2024", url: "https://inbusiness.kz/ru/last/almatinskie-shkoly-peregruzheny-deficit-mest-sostavlyaet-27-tysyach" },
    { year: "2025/26", value: 357222, note: "школьников в 360 школах (гос. и частные)", src: "акимат Алматы, 25.05.2026", url: "https://www.gov.kz/memleket/entities/almaty/press/news/details/1227828?lang=ru" },
    { year: "2026", value: 314345, note: "в 227 государственных школах (ещё 42 758 — в 133 частных)", src: "baq.kz, 16.06.2026", url: "https://rus.baq.kz/v-almaty-rastyot-chislo-shkolnikov-ne-hvataet-shkol-v-kakom-rayone-nablyudaetsya-samyy-ostryy-defitsit-320031173/" }
  ],
  growth5y: { value: 33628, note: "прирост контингента учащихся за 5 лет", src: "baq.kz, 16.06.2026" },
  deficit: [
    { year: 2022, value: 19600, note: "≈; Алатауский — более 7 000 (36% городского дефицита)", src: "forbes.kz; orda.kz, 30.04.2026", url: "https://orda.kz/programma-keleshek-mektepteri-spravljaetsja-li-ona-s-nehvatkoj-shkol-v-almaty-414126/" },
    { year: 2023, value: 30000, note: "«превышал 30 тысяч»", src: "inbusiness.kz, 23.08.2024", url: "https://inbusiness.kz/ru/last/almatinskie-shkoly-peregruzheny-deficit-mest-sostavlyaet-27-tysyach" },
    { year: 2024, value: 27000, note: "«около 27 тыс.»; 86 из 215 школ с серьёзной перегрузкой", src: "inbusiness.kz, 23.08.2024", url: "https://inbusiness.kz/ru/last/almatinskie-shkoly-peregruzheny-deficit-mest-sostavlyaet-27-tysyach" },
    { year: 2025, value: 34000, note: "на конец мая, нехватка в 99 школах", src: "informburo.kz, 30.07.2025", url: "https://informburo.kz/novosti/v-almaty-ne-xvataet-34-tysiaci-uceniceskix-mest-spisok-samyx-zagruzennyx-skol" },
    { year: 2026, value: 29735, note: "в государственных школах", src: "baq.kz, 16.06.2026", url: "https://rus.baq.kz/v-almaty-rastyot-chislo-shkolnikov-ne-hvataet-shkol-v-kakom-rayone-nablyudaetsya-samyy-ostryy-defitsit-320031173/" }
  ],
  // Официальные районные цифры дефицита
  districtDeficit: {
    "Алатауский":    { value: 5368, year: 2026, src: "baq.kz, 16.06.2026" },
    // Аким района Н. Тогизбаева на заседании общественного совета, 29.04.2026: «дефицит ученических мест превышает четыре тысячи»
    // (по району в целом; в марте 2025 г. — 3 572). В расчёте — нижняя граница 4 000.
    "Наурызбайский": { value: 4000, label: "> 4 000", year: 2026, src: "аким района Н. Тогизбаева, 29.04.2026 (informburo.kz, bes.media)", url: "https://informburo.kz/novosti/deficit-soxraniaetsia-estestvennym-obrazom-pocemu-v-nauryzbaiskom-raione-almaty-ne-xvataet-mest-v-skolax" }
  },
  plans: [
    "Келешек мектептері: 21 школа на 34 800 мест, из них 14 на 24 800 мест введены (Алатауский 5, Наурызбайский 4, Бостандыкский 2, Алмалинский 1, Ауэзовский 1, Медеуский 1)",
    "К 1 сентября 2026 г. — 8 школ на 11 050 мест",
    "2025–2026 уч. год: введено 37 объектов образования, около 40 тыс. новых мест"
  ]
};
