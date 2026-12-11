// Topic tags on a chat, so the host sees what a guest wants before opening it.
// Two sources: free keyword rules run on every guest message (English, Hebrew, a little
// Turkish/Russian/Arabic), and the AI's own tags, returned inside the draft call it already makes.
// Pure functions: tested in test/tags.test.ts. The inbox colours a tag by its kind.

export type TagKind = "pet" | "price" | "guests" | "trip" | "park" | "other";

interface Rule {
  tag: string;
  kind: TagKind;
  re: RegExp;
}

// Hebrew has no \b word boundaries in JS regex, so Hebrew words are matched as plain substrings.
const RULES: Rule[] = [
  { tag: "Dog", kind: "pet", re: /\b(dogs?|pupp(y|ies)|doggy)\b|כלב|köpe[kğ]|собак|كلب/i },
  { tag: "Pet", kind: "pet", re: /\b(pets?|cats?|kitten)\b|חיית מחמד|חתול|evcil|kedi|кошк|питом/i },
  { tag: "Price", kind: "price", re: /\b(price|prices|cost|costs|how much|rate|discount|cheaper|budget)\b|מחיר|כמה עולה|כמה זה עולה|הנחה|עלות|fiyat|ücret|цена|цену|стоимост|сколько стоит|سعر/i },
  { tag: "Parking", kind: "park", re: /\b(parking|park (the|my|our) car|car park|garage)\b|חני[יה]|otopark|парков/i },
  { tag: "Early check-in", kind: "trip", re: /\b(early check[- ]?in|check[- ]?in early|arrive (a bit )?early|come (in )?early|earlier check[- ]?in)\b|כניסה מוקדמת|צ.?ק.?אין מוקדם|להגיע מוקדם|להיכנס מוקדם|erken giriş|ранн(ий|его) заезд/i },
  { tag: "Late checkout", kind: "trip", re: /\b(late check[- ]?out|check[- ]?out late|leave (a bit )?later|stay (a bit )?longer on)\b|יציאה מאוחרת|צ.?ק.?אאוט מאוחר|לצאת מאוחר|geç çıkış|поздн(ий|его) выезд/i },
  { tag: "Arrival time", kind: "trip", re: /\b(airport|flight|landing|we land|arriv(e|ing|al) (at|around|by) \d|eta)\b|שדה תעופה|נתב.?ג|טיסה|נוחתים|נגיע ב|havaliman|uçu[sş]|аэропорт|рейс/i },
  { tag: "Kids", kind: "guests", re: /\b(baby|babies|infant|toddler|crib|cot|kids|children|child)\b|ילד|תינוק|עריסה|לול|bebek|çocuk|ребен|детей|дети/i },
  { tag: "Wi-Fi", kind: "other", re: /\b(wi-?fi|internet|wireless)\b|אינטרנט|וויי.?פיי|ווייפיי|интернет/i },
  { tag: "Shelter", kind: "other", re: /\b(shelter|safe room|bomb|sirens?|mamad)\b|מקלט|ממ.?ד|אזעק|sığınak|убежищ/i },
  { tag: "Directions", kind: "trip", re: /\b(address|directions|how (do|can) (we|i) get|where is (it|the)|how to get)\b|כתובת|איך מגיעים|איך להגיע|nasıl gid|adres|как добраться|адрес/i },
  { tag: "Cancel", kind: "other", re: /\b(cancel|cancell?ation|refund)\b|ביטול|לבטל|החזר כספי|iptal|отмен|возврат/i },
  { tag: "Towels", kind: "other", re: /\b(towels?|linen|sheets|bedding)\b|מגבות|מצעים/i },
];

const NUMBER_WORDS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  שניים: 2, שתיים: 2, שלושה: 3, שלוש: 3, ארבעה: 4, ארבע: 4, חמישה: 5, חמש: 5, שישה: 6, שש: 6,
};

// "we are 3 adults", "for 4 people", "אנחנו 3", "3 אנשים", "two adults and a baby".
export function guestCount(text: string): number | null {
  const n = (s: string) => NUMBER_WORDS[s.toLowerCase()] ?? Number(s);
  const patterns = [
    /\b(\d{1,2}|two|three|four|five|six|seven|eight)\s+(adults|people|persons|guests|of us|pax)\b/i,
    /\bwe(?:'re| are)\s+(\d{1,2}|two|three|four|five|six|seven|eight)\b/i,
    /(\d{1,2}|שניים|שתיים|שלושה|שלוש|ארבעה|ארבע|חמישה|חמש|שישה|שש)\s+(אנשים|מבוגרים|אורחים|נפשות)/,
    /אנחנו\s+(\d{1,2}|שניים|שתיים|שלושה|שלוש|ארבעה|ארבע|חמישה|חמש|שישה|שש)(?![\d:])/,
    /(\d{1,2})\s+(kişi|yetişkin|человек|взрослых)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const value = n(m[1]);
      if (Number.isFinite(value) && value >= 1 && value <= 30) return value;
    }
  }
  return null;
}

export function keywordTags(texts: string[]): string[] {
  const all = texts.join("\n");
  const out: string[] = [];
  const guests = guestCount(all);
  if (guests && guests >= 2) out.push(`${guests} guests`);
  for (const r of RULES) {
    if (r.re.test(all)) out.push(r.tag);
  }
  // "Dog" already says pet.
  return out.includes("Dog") ? out.filter((t) => t !== "Pet") : out;
}

export function tagKind(tag: string): TagKind {
  if (/^\d+ guests$/.test(tag)) return "guests";
  const rule = RULES.find((r) => r.tag.toLowerCase() === tag.toLowerCase());
  if (rule) return rule.kind;
  const t = tag.toLowerCase();
  if (/dog|pet|cat/.test(t)) return "pet";
  if (/pric|cost|discount|offer|rate|budget/.test(t)) return "price";
  if (/guest|adult|people|person|kid|baby|child|famil|group|party size/.test(t)) return "guests";
  if (/park|car/.test(t)) return "park";
  if (/check|arriv|airport|flight|late|early|direction|taxi|train/.test(t)) return "trip";
  return "other";
}

// Words about the chat itself, not about what the guest wants: no use as a tag.
const NOT_A_TOPIC = /^(inquiry|enquiry|upsell|booking|booked|question|questions|request|reservation|greeting|general|info|information|other|reply|message|guest|host|airbnb|booking\.com|english|hebrew|turkish|russian|arabic|french|german)$/i;

// The AI's tags: short English labels only, nothing that could carry markup or a link.
export function cleanAiTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t): t is string => typeof t === "string")
    // Markup or anything link-like is dropped whole, not cleaned up.
    .filter((t) => !/[<>/\\@]|https?:|www\.|\.[a-z]{2,}\b/i.test(t))
    // "Arrival_directions" and "ArrivalDirections" are two words, not one.
    .map((t) => t.replace(/[_.]+/g, " ").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"))
    .map((t) => t.replace(/[^\p{L}\p{N} :'-]/gu, "").replace(/\s+/g, " ").trim())
    .map((t) => t.split(" ").map((w, i) => (i === 0 ? w : /^\p{Lu}\p{Ll}/u.test(w) ? w.toLowerCase() : w)).join(" "))
    .filter((t) => t.length >= 2 && t.length <= 24 && !NOT_A_TOPIC.test(t))
    .map((t) => t[0].toUpperCase() + t.slice(1))
    .slice(0, 3);
}

// Same meaning in other words: "Price question" after "Price", "3 adults" after "3 guests",
// "Early check-in request" after "Early check-in".
function sameMeaning(a: string, b: string): boolean {
  const ka = tagKind(a);
  if (ka !== tagKind(b)) return false;
  // "Arrival time" and "Arrival directions": same first word, same topic.
  const fa = a.toLowerCase().split(" ")[0];
  if (fa.length >= 4 && fa === b.toLowerCase().split(" ")[0]) return true;
  if (ka === "price" || ka === "pet" || ka === "park") return true;
  // One head count is enough, but "Kids" says something a head count does not.
  if (ka === "guests") {
    const kids = (t: string) => /kid|child|baby|famil/i.test(t);
    return kids(a) === kids(b);
  }
  if (/^\d/.test(a) && /^\d/.test(b)) return true;
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  return la.includes(lb) || lb.includes(la);
}

// Keyword tags first (they are certain), then AI tags that add something new. At most 4.
export function mergeTags(...lists: string[][]): string[] {
  const out: string[] = [];
  for (const tag of lists.flat()) {
    if (out.some((t) => sameMeaning(t, tag))) continue;
    out.push(tag);
  }
  return out.slice(0, 4);
}

export function parseTags(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((t): t is string => typeof t === "string").slice(0, 6) : [];
  } catch {
    return [];
  }
}
