// Medical data filter — server-side protection against sending patient data to AI providers.
// This is NOT a replacement for clinical judgment. It's a technical safeguard.
// The filter errs on the side of caution: suspicious messages are blocked.
//
// Note: \b word boundaries don't work with Cyrillic in JavaScript, so we use
// direct pattern matching without \b.
//
// Design: Strong personal medical signals (complaints, medications, diagnoses with personal
// pronouns) block the message unconditionally. General medical terms used in marketing
// context (e.g., "SEO для страницы головной боли") are allowed.

// Strong signals — personal medical data that should ALWAYS be blocked
const STRONG_PATIENT_PATTERNS: RegExp[] = [
  // Personal complaints with "у меня", "мне", "мой" + pain/symptom
  /у меня.*(?:болит|боли|боль|беспокоит|диагноз|давление|температур|тошнит|кружит)/i,
  /мне.*(?:болит|больно|диагноз|назначил|прописал|выписал|поставили)/i,
  /мо[йяеё].*(?:болит|боли|боль|диагноз|анализ|обследовани)/i,
  // Taking medications
  /(?:принимаю|пью|колю|принимал|выписали|прописали|назначили).*(?:препарат|лекарств|таблетк|укол|лечени)/i,
  // Test results (personal context)
  /(?:анализ|мрт|узи|рентген|энцефалограмм|обследовани).*(?:показал|выявил|обнаружил|обнаружен)/i,
  // Specific patient referral
  /(?:пациент|больн(?:ая|ой|аго|ого)).*(?:обратил|поступил|жалуется|предъявляет)/i,
  // Symptoms with body parts in first person
  /(?:у меня|меня|мне).*(?:голов[ау]|ше[яю]|спин[аеу]|поясниц[аеу]|сустав|позвоночник|рук[ауи]|ног[ауи]|пальц).*(?:болит|ноет|немеет|крутит|стреляет|ломит)/i,
  // Specific vital signs with numbers
  /(?:давлени[ея]|пульс|сахар|температур[ау]).*\d+/i,
  // "Я пациент" patterns
  /(?:^|\s)я (?:пациент|больн(?:ая|ой))/i,
];

// Weaker signals — medical terms that might be used in marketing context
// These only trigger blocking if no marketing context is detected
const WEAK_PATIENT_PATTERNS: RegExp[] = [
  /(?:жалуюсь|жалоба|беспокоит|болит|боли|боль|болею|заболел|заболевани)/i,
  /(?:диагноз|диагностирован|диагностика|обследован[ие]|осмотр)/i,
  /(?:анализ[ы]?|кровь|моча|мрт|узи|рентген|энцефалограмм[аы]?|обследовани[ея])/i,
  /(?:лекарств[оа]|препарат[ы]?|таблетк[иау]|укол[ы]?|терапи[юи]|назначени[ея]?|медикамент)/i,
  /(?:принимаю|пью|колю|принимал|прописали|выписали|назначили|рекомендовали)/i,
  /(?:операци[яю]|хирург|госпитализаци[яю]|стационар)/i,
];

// Marketing context markers — if these are present, weak medical signals are allowed
const MARKETING_MARKERS: RegExp[] = [
  /(?:SEO|трафик|посещаемость|конверси[яю]|продвижени[ея]|маркетинг)/i,
  /(?:поисков[а-я]|ранжировани[ея]|индексаци[яю]|позици[яи]|выдача)/i,
  /(?:реклам[ау]|директ|метрик[ау]|аналитик[ау]|статистик[ау])/i,
  /(?:сайт|страниц[ауеы]|блог|стать[яию]|контент|публикаци[яю])/i,
  /(?:услуг[аи]|цена[ы]|стоимость|запис[ьи]|консультаци[яю])/i,
  /(?:конкурент|анализ|аудит|оптимизаци[яю]|улучшени[ея])/i,
  /(?:как улучшить|как повысить|как привлечь|посоветуй|оцени)/i,
  /(?:направлени[ея]|семантик[ау]|запрос[ы]|ключевые слова|перелинковк[ау])/i,
  /(?:план|стратеги[яю]|результат|эффективность|показател[иь])/i,
  /(?:неврологи[яю]|услуг[аи]|врач|консультаци[яю])\s+(?:SEO|трафик|продвижени[ее]|поиск|сайт|страниц)/i,
];

export interface MedicalFilterResult {
  blocked: boolean;
  reason?: string;
}

/**
 * Check if a message contains potential medical personal data.
 * Returns { blocked: true } with a reason if the message should not be sent to AI.
 *
 * Logic:
 * 1. STRONG patient patterns ALWAYS block (personal complaints, medications, etc.)
 * 2. WEAK patient patterns block only if no marketing context is detected
 * 3. General marketing questions pass through regardless of medical terms
 */
export function checkMedicalContent(message: string): MedicalFilterResult {
  if (!message || message.trim().length === 0) {
    return { blocked: false };
  }

  // Step 1: Check for strong personal medical signals (always block)
  for (const pattern of STRONG_PATIENT_PATTERNS) {
    if (pattern.test(message)) {
      return {
        blocked: true,
        reason: "Сообщение содержит персональные медицинские данные. ИИ-маркетолог работает только с маркетинговыми данными и не обрабатывает сведения о пациентах.",
      };
    }
  }

  // Step 2: Check for marketing context
  const isMarketing = MARKETING_MARKERS.some(p => p.test(message));

  // Step 3: Check for weak medical signals
  const hasWeakMedicalSignal = WEAK_PATIENT_PATTERNS.some(p => p.test(message));

  if (hasWeakMedicalSignal && !isMarketing) {
    return {
      blocked: true,
      reason: "Сообщение содержит потенциальные медицинские данные. ИИ-маркетолог работает только с маркетинговыми данными. Пожалуйста, задайте вопрос о продвижении сайта.",
    };
  }

  return { blocked: false };
}

/**
 * Verify that a string does NOT look like a masked/truncated credential.
 * Masked values end with "..." and are short.
 */
export function isMaskedCredential(value: string): boolean {
  return value.endsWith("...") && value.length < 20;
}
