import ar from './locales/ar.json';
import en from './locales/en.json';
import fr from './locales/fr.json';
import { preAuthTranslations } from './preauthTranslations';

export const supportedLanguages = ['fr', 'en', 'ar'] as const;
export type LanguageCode = (typeof supportedLanguages)[number];

export type TranslationOptions = Record<
  string,
  string | number | boolean | null | undefined
> & {
  defaultValue?: string;
  lng?: LanguageCode;
};

export const languageLocales: Record<LanguageCode, string> = {
  fr: 'fr-FR',
  en: 'en-US',
  ar: 'ar-SA',
};

export const translations = {
  fr: {
    ...fr,
    preauth: preAuthTranslations.fr,
    accessibility: {
      loadingApplication: "Chargement de l'application",
      doubleTapConfirm: 'Touchez deux fois pour confirmer.',
      doubleTapSelect: 'Touchez deux fois pour selectionner.',
      doubleTapOpen: 'Touchez deux fois pour ouvrir.',
      doubleTapGoBack: "Touchez deux fois pour revenir a l'ecran precedent.",
      doubleTapActivate: 'Touchez deux fois pour activer.',
      passwordShow: 'Afficher le mot de passe',
      passwordHide: 'Masquer le mot de passe',
    },
    languageNames: {
      fr: 'Francais',
      en: 'Anglais',
      ar: 'Arabe',
    },
    assistantSettings: {
      title: 'Profil assistant',
      settings: 'Parametres',
      languageSettings: 'Parametres de langue, actuellement {{language}}',
      unlinkAccount: "Dissocier l'utilisateur",
      unlinkAccessibilityLabel: "Dissocier de l'utilisateur associe",
      unlinkConfirmTitle: 'Dissocier le compte',
      unlinkConfirmMessage: "Voulez-vous vraiment dissocier cet utilisateur ?",
      unlinkSuccess: 'Compte dissocie.',
      unlinkNoPairing: 'Aucun utilisateur associe.',
      unlinkFailed: 'Dissociation impossible.',
      logout: 'Se deconnecter',
      logoutAccessibilityLabel: "Se deconnecter de l'application",
      logoutConfirmTitle: 'Deconnexion',
      logoutConfirmMessage: 'Voulez-vous vous deconnecter et revenir au choix de la langue ?',
      logoutSuccess: 'Deconnexion effectuee.',
      noPairedUser: 'Aucun utilisateur associe',
    },
    auth: {
      ...fr.auth,
      createAccountSubtitle: 'Creez votre compte pour commencer',
      passwordMismatch: 'Les mots de passe ne correspondent pas',
      passwordTooShort: 'Le mot de passe doit contenir au moins 6 caracteres',
    },
    home: {
      ...fr.home,
      voiceReady: 'Interaction vocale prete.',
      cameraPreviewReady: 'Camera activee en arriere-plan.',
      objectAnalysis: "Analyse d'objets",
    },
    camera: {
      ...fr.camera,
      title: 'Camera',
    },
    ocr: {
      ...fr.ocr,
      apiKeyMissing:
        'Ajoutez EXPO_PUBLIC_VISION_API_KEY dans .env.local puis redemarrez l application pour activer la lecture de texte.',
      apiKeyInvalid:
        'La cle Gemini dans .env.local est invalide. Remplacez EXPO_PUBLIC_VISION_API_KEY par une vraie cle Google AI Studio puis redemarrez l application.',
    },
    voiceAssistant: {
      ...fr.voiceAssistant,
      title: 'Assistant vocal IA',
      subtitle:
        "Maintenez le micro, parlez en arabe, francais ou anglais, puis l application transcrit, repond et lit la reponse.",
      ready: 'Maintenez le microphone pour poser votre prochaine question.',
      listening: "J'ecoute...",
      thinking: 'Je reflechis...',
      speaking: 'Lecture en cours...',
      replyReady: 'Pret pour la question suivante.',
      languageLabel: 'Langue de reponse',
      languageArabic: 'Arabe',
      languageFrench: 'Francais',
      languageEnglish: 'Anglais',
      conversationEmptyTitle: 'Votre conversation apparaitra ici.',
      conversationEmptyBody:
        'Maintenez le microphone, parlez naturellement, puis la transcription et la reponse s afficheront comme un chat.',
      stopSpeaking: 'Arreter la lecture',
      clearConversation: 'Effacer le chat',
      conversationCleared: 'Conversation effacee.',
      permissionSettingsTitle: 'Acces microphone desactive',
      permissionSettingsBody:
        "Activez l acces au microphone dans les reglages pour enregistrer votre voix.",
      openSettings: 'Ouvrir les reglages',
      youLabel: 'Vous',
      assistantLabel: 'Assistant',
      statusLabel: 'Statut',
    },
    voiceAssistantAr: {
      ...ar.voiceAssistant,
      title: 'المساعد الصوتي الذكي',
      subtitle:
        'اضغط مطولا على الميكروفون وتحدث بالعربية أو الفرنسية أو الإنجليزية، وسيحوّل التطبيق كلامك إلى نص ثم يرد عليك صوتيا.',
      ready: 'اضغط مطولا على الميكروفون لطرح سؤالك التالي.',
      listening: 'أستمع الآن...',
      thinking: 'أفكر الآن...',
      speaking: 'أقرأ الرد الآن...',
      replyReady: 'جاهز للسؤال التالي.',
      languageLabel: 'لغة رد المساعد',
      languageArabic: 'العربية',
      languageFrench: 'الفرنسية',
      languageEnglish: 'الإنجليزية',
      conversationEmptyTitle: 'ستظهر محادثتك هنا.',
      conversationEmptyBody:
        'اضغط مطولا على الميكروفون وتحدث بشكل طبيعي، ثم ستظهر الكتابة والرد مثل المحادثة.',
      stopSpeaking: 'إيقاف القراءة',
      clearConversation: 'مسح المحادثة',
      conversationCleared: 'تم مسح المحادثة.',
      permissionSettingsTitle: 'إذن الميكروفون متوقف',
      permissionSettingsBody:
        'فعّل إذن الميكروفون من الإعدادات حتى تتمكن من تسجيل صوتك.',
      openSettings: 'فتح الإعدادات',
      youLabel: 'أنت',
      assistantLabel: 'المساعد',
      statusLabel: 'الحالة',
    },
    pairing: {
      ...fr.pairing,
      title: 'Appairage',
      connectTitle: "Connecter un utilisateur",
      connectSubtitle:
        "Entrez le code numerique a 6 chiffres affiche dans le profil de l'utilisateur aveugle ou malvoyant.",
      identityTitle: 'Identite d appairage',
      generateCode: 'Voir le code',
      enterCode: 'Entrer le code',
      paired: 'Associe avec {{name}}',
      pending: 'En attente...',
      inviteCode: "Code d'appairage",
      myPairingCode: "Mon code d'appairage",
      accountCodeTitle: "Code d'appairage",
      accountCodeAssistantHint:
        "Seuls les comptes aveugles et malvoyants disposent d'un code d'appairage.",
      accountCodeSecondaryHint:
        "Les comptes assistant se connectent avec ce code, mais n'en recoivent pas.",
      blindIntro: 'Votre code numerique est pret. Partagez-le avec votre assistant.',
      assistantIntro: "Entrez le code d'appairage a 6 chiffres de l'utilisateur.",
      voiceCode: "Votre code d'appairage est {{code}}",
      uniqueCodeAnnouncement: "Votre code d'appairage unique est {{code}}. Veuillez le partager avec votre assistant pour lier vos comptes.",
      uniqueCodeInstructions: 'Partagez ce code avec votre assistant pour lier vos comptes.',
      codeVisibleWhilePaired:
        'Votre code reste visible ici meme lorsqu un assistant est deja connecte.',
      codeReady: 'Code pret',
      codeUnavailable: 'Code indisponible',
      waitingForAssistant: "En attente de l'assistant",
      submitCode: 'Associer',
      connecting: 'Connexion...',
      connectedTo: 'Connexion reussie avec {{name}}.',
      connectedUserFallback: "l'utilisateur selectionne",
      speakCode: 'Lire le code',
      continueAfterCode: 'Continuer',
      continueToHome: "Continuer vers l'accueil",
      success: 'Appairage reussi.',
      failed: 'Appairage impossible.',
      invalidCode: "Entrez un code d'appairage valide.",
      activePairing: 'Appairage actif',
      codeAccessibilityLabel: "Code d'appairage {{code}}",
      inputAccessibilityLabel: "Champ du code d'appairage",
    },
    permissions: {
      ...fr.permissions,
      title: "Autorisations d'acces",
      subtitle: 'Autorisez ces acces pour activer la camera, la voix et les alertes.',
      cameraReason: "La camera est necessaire pour la detection d'objets et la lecture.",
      microphoneReason: 'Le microphone est necessaire pour les commandes vocales et les appels.',
      locationReason: 'La localisation est necessaire pour les alertes et la navigation.',
      requestOne: 'Autoriser {{permission}}',
      grantAll: 'Autoriser tout',
      continueToApp: 'Continuer',
      allGranted: 'Autorisations accordees.',
      saved: 'Autorisations enregistrees.',
    },
    onboarding: {
      ...fr.onboarding,
      languageSubtitle: 'Vous pourrez la modifier plus tard dans les parametres.',
      languagePrompt: 'Selectionnez votre langue pour continuer.',
      languageOptionHint: 'Choisir cette langue',
      languageSelected: '{{language}} selectionne',
      modeSubtitle: "Choisissez l'experience qui correspond a vos besoins.",
      modePrompt: "Selectionnez votre mode d'utilisation.",
      modeOptionHint: 'Choisir ce mode',
      modeActivated: '{{mode}} active',
    },
  },
  en: {
    ...en,
    preauth: preAuthTranslations.en,
    accessibility: {
      loadingApplication: 'Loading application',
      doubleTapConfirm: 'Double tap to confirm.',
      doubleTapSelect: 'Double tap to select.',
      doubleTapOpen: 'Double tap to open.',
      doubleTapGoBack: 'Double tap to go back to the previous screen.',
      doubleTapActivate: 'Double tap to activate.',
      passwordShow: 'Show password',
      passwordHide: 'Hide password',
    },
    languageNames: {
      fr: 'French',
      en: 'English',
      ar: 'Arabic',
    },
    assistantSettings: {
      title: 'Assistant Profile',
      settings: 'Settings',
      languageSettings: 'Language settings, currently {{language}}',
      unlinkAccount: 'Unlink Account',
      unlinkAccessibilityLabel: 'Unlink from paired user',
      unlinkConfirmTitle: 'Unlink account',
      unlinkConfirmMessage: 'Are you sure you want to unlink from the paired user?',
      unlinkSuccess: 'Account unlinked.',
      unlinkNoPairing: 'No paired user.',
      unlinkFailed: 'Unable to unlink account.',
      logout: 'Logout',
      logoutAccessibilityLabel: 'Logout from application',
      logoutConfirmTitle: 'Logout',
      logoutConfirmMessage: 'Do you want to logout and return to language selection?',
      logoutSuccess: 'Logged out.',
      noPairedUser: 'No Paired User',
    },
    auth: {
      ...en.auth,
      createAccountSubtitle: 'Create your account to get started',
      passwordMismatch: 'Passwords do not match',
      passwordTooShort: 'Password must be at least 6 characters',
    },
    home: {
      ...en.home,
      voiceReady: 'Voice interaction is ready.',
      cameraPreviewReady: 'Camera is active in the background.',
      objectAnalysis: 'Object Analysis',
    },
    camera: {
      ...en.camera,
      title: 'Camera',
    },
    ocr: {
      ...en.ocr,
      apiKeyMissing:
        'Add EXPO_PUBLIC_VISION_API_KEY to .env.local and restart the app to enable text reading.',
      apiKeyInvalid:
        'The Gemini key in .env.local is invalid. Replace EXPO_PUBLIC_VISION_API_KEY with a real Google AI Studio key, then restart the app.',
    },
    voiceAssistant: {
      ...en.voiceAssistant,
      title: 'AI Voice Assistant',
      subtitle:
        'Hold the mic, speak in Arabic, French, or English, and the app will transcribe, answer, and read the reply aloud.',
      ready: 'Hold the microphone to ask your next question.',
      listening: 'Listening...',
      thinking: 'Thinking...',
      speaking: 'Speaking...',
      replyReady: 'Ready for the next question.',
      languageLabel: 'Assistant language',
      languageArabic: 'Arabic',
      languageFrench: 'French',
      languageEnglish: 'English',
      conversationEmptyTitle: 'Your conversation will appear here.',
      conversationEmptyBody:
        'Hold the microphone, speak naturally, and each transcript plus reply will stack like a chat.',
      stopSpeaking: 'Stop speaking',
      clearConversation: 'Clear chat',
      conversationCleared: 'Conversation cleared.',
      permissionSettingsTitle: 'Microphone access is off',
      permissionSettingsBody:
        'Enable microphone access in Settings to record your voice.',
      openSettings: 'Open Settings',
      youLabel: 'You',
      assistantLabel: 'Assistant',
      statusLabel: 'Status',
    },
    pairing: {
      ...en.pairing,
      title: 'Pairing',
      connectTitle: 'Connect to User',
      connectSubtitle:
        'Enter the 6-digit pairing code shown in the blind or low-vision user profile.',
      identityTitle: 'Pairing Identity',
      generateCode: 'View Code',
      enterCode: 'Enter Code',
      paired: 'Paired with {{name}}',
      pending: 'Pending...',
      inviteCode: 'Pairing Code',
      myPairingCode: 'My Pairing Code',
      accountCodeTitle: 'Pairing code',
      accountCodeAssistantHint:
        'Only blind and low-vision accounts receive a pairing code.',
      accountCodeSecondaryHint:
        'Assistant accounts connect with this code but never receive one.',
      blindIntro: 'Your numeric pairing code is ready. Share it with your assistant.',
      assistantIntro: "Enter the user's 6-digit pairing code.",
      voiceCode: 'Your pairing code is {{code}}',
      uniqueCodeAnnouncement: 'Your unique pairing code is {{code}}. Please share this with your assistant to link your accounts.',
      uniqueCodeInstructions: 'Please share this code with your assistant to link your accounts.',
      codeVisibleWhilePaired:
        'Your code stays visible here even after an assistant is connected.',
      codeReady: 'Code ready',
      codeUnavailable: 'Pairing code unavailable',
      waitingForAssistant: 'Waiting for assistant',
      submitCode: 'Link Account',
      connecting: 'Connecting...',
      connectedTo: 'Connected successfully to {{name}}.',
      connectedUserFallback: 'the selected user',
      speakCode: 'Speak Code',
      continueAfterCode: 'Continue',
      continueToHome: 'Continue to Home',
      success: 'Pairing successful.',
      failed: 'Unable to pair accounts.',
      invalidCode: 'Enter a valid pairing code.',
      activePairing: 'Active pairing',
      codeAccessibilityLabel: 'Pairing code {{code}}',
      inputAccessibilityLabel: 'Pairing code field',
    },
    permissions: {
      ...en.permissions,
      title: 'Access Grants',
      subtitle: 'Allow these permissions to enable camera, voice, and safety alerts.',
      cameraReason: 'Camera is needed for object detection and reading.',
      microphoneReason: 'Microphone is needed for voice commands and calls.',
      locationReason: 'Location is needed for alerts and navigation.',
      requestOne: 'Allow {{permission}}',
      grantAll: 'Allow All',
      continueToApp: 'Continue',
      allGranted: 'Permissions granted.',
      saved: 'Permissions saved.',
    },
    onboarding: {
      ...en.onboarding,
      languageSubtitle: 'You can change it later in settings.',
      languagePrompt: 'Select your language to continue.',
      languageOptionHint: 'Choose this language',
      languageSelected: '{{language}} selected',
      modeSubtitle: 'Choose the experience that matches your needs.',
      modePrompt: 'Select your usage mode.',
      modeOptionHint: 'Choose this mode',
      modeActivated: '{{mode}} activated',
    },
  },
  ar: {
    ...ar,
    preauth: preAuthTranslations.ar,
    accessibility: {
      loadingApplication: 'تحميل التطبيق',
      doubleTapConfirm: 'اضغط مرتين للتأكيد.',
      doubleTapSelect: 'اضغط مرتين للاختيار.',
      doubleTapOpen: 'اضغط مرتين للفتح.',
      doubleTapGoBack: 'اضغط مرتين للعودة إلى الشاشة السابقة.',
      doubleTapActivate: 'اضغط مرتين للتفعيل.',
      passwordShow: 'إظهار كلمة المرور',
      passwordHide: 'إخفاء كلمة المرور',
    },
    languageNames: {
      fr: 'الفرنسية',
      en: 'الإنجليزية',
      ar: 'العربية',
    },
    assistantSettings: {
      title: 'ملف المساعد',
      settings: 'الإعدادات',
      languageSettings: 'إعدادات اللغة، حاليا {{language}}',
      unlinkAccount: 'فصل الحساب',
      unlinkAccessibilityLabel: 'فصل المستخدم المرتبط',
      unlinkConfirmTitle: 'فصل الحساب',
      unlinkConfirmMessage: 'هل تريد فصل المستخدم المرتبط؟',
      unlinkSuccess: 'تم فصل الحساب.',
      unlinkNoPairing: 'لا يوجد مستخدم مرتبط.',
      unlinkFailed: 'تعذر فصل الحساب.',
      logout: 'تسجيل الخروج',
      logoutAccessibilityLabel: 'تسجيل الخروج من التطبيق',
      logoutConfirmTitle: 'تسجيل الخروج',
      logoutConfirmMessage: 'هل تريد تسجيل الخروج والعودة إلى اختيار اللغة؟',
      logoutSuccess: 'تم تسجيل الخروج.',
      noPairedUser: 'لا يوجد مستخدم مرتبط',
    },
    auth: {
      ...ar.auth,
      createAccountSubtitle: 'أنشئ حسابك للبدء',
      passwordMismatch: 'كلمات المرور غير متطابقة',
      passwordTooShort: 'يجب أن تحتوي كلمة المرور على 6 أحرف على الأقل',
    },
    home: {
      ...ar.home,
      voiceReady: 'التفاعل الصوتي جاهز.',
      cameraPreviewReady: 'الكاميرا مفعلة في الخلفية.',
      objectAnalysis: '\u062a\u062d\u0644\u064a\u0644 \u0627\u0644\u0623\u062c\u0633\u0627\u0645',
    },
    camera: {
      ...ar.camera,
      title: 'الكاميرا',
    },
    voiceAssistant: {
      ...ar.voiceAssistant,
      title: 'المساعد الصوتي الذكي',
      subtitle:
        'اضغط مطولا على الميكروفون وتحدث بالعربية أو الفرنسية أو الإنجليزية، وسيحوّل التطبيق كلامك إلى نص ثم يرد عليك صوتيا.',
      ready: 'اضغط مطولا على الميكروفون لطرح سؤالك التالي.',
      listening: 'أستمع الآن...',
      thinking: 'أفكر الآن...',
      speaking: 'أقرأ الرد الآن...',
      replyReady: 'جاهز للسؤال التالي.',
      languageLabel: 'لغة رد المساعد',
      languageArabic: 'العربية',
      languageFrench: 'الفرنسية',
      languageEnglish: 'الإنجليزية',
      conversationEmptyTitle: 'ستظهر محادثتك هنا.',
      conversationEmptyBody:
        'اضغط مطولا على الميكروفون وتحدث بشكل طبيعي، ثم ستظهر الكتابة والرد مثل المحادثة.',
      stopSpeaking: 'إيقاف القراءة',
      clearConversation: 'مسح المحادثة',
      conversationCleared: 'تم مسح المحادثة.',
      permissionSettingsTitle: 'إذن الميكروفون متوقف',
      permissionSettingsBody:
        'فعّل إذن الميكروفون من الإعدادات حتى تتمكن من تسجيل صوتك.',
      openSettings: 'فتح الإعدادات',
      youLabel: 'أنت',
      assistantLabel: 'المساعد',
      statusLabel: 'الحالة',
    },
    pairing: {
      ...ar.pairing,
      title: 'الاقتران',
      identityTitle: 'Pairing Identity',
      generateCode: 'إنشاء رمز',
      enterCode: 'إدخال الرمز',
      paired: 'مقترن مع {{name}}',
      pending: 'قيد الانتظار...',
      inviteCode: 'رمز الاقتران',
      myPairingCode: 'رمز الاقتران الخاص بي',
      accountCodeTitle: 'رمز الحساب الفريد',
      accountCodeAssistantHint:
        'يتم تعيين هذا الرمز تلقائيا لحسابك للتعريف والاقتران.',
      accountCodeSecondaryHint:
        'احتفظ بهذا الرمز كمعرف احتياطي لحسابك.',
      blindIntro: 'رمزك ظاهر على الشاشة. شاركه مع المساعد.',
      assistantIntro: 'أدخل رمز الاقتران الخاص بالمستخدم.',
      voiceCode: 'رمز الاقتران الخاص بك هو {{code}}',
      uniqueCodeAnnouncement: 'رمز الاقتران الفريد الخاص بك هو {{code}}. يرجى مشاركته مع مساعدك لربط الحسابين.',
      uniqueCodeInstructions: 'شارك هذا الرمز مع مساعدك لربط الحسابين.',
      codeReady: 'الرمز جاهز',
      codeUnavailable: 'رمز الاقتران غير متاح',
      waitingForAssistant: 'في انتظار المساعد',
      submitCode: 'ربط الحساب',
      speakCode: 'قراءة الرمز',
      continueAfterCode: 'متابعة',
      continueToHome: 'متابعة إلى الرئيسية',
      success: 'تم الاقتران بنجاح.',
      failed: 'تعذر إتمام الاقتران.',
      invalidCode: 'أدخل رمز اقتران صالحا.',
      activePairing: 'اقتران نشط',
      codeAccessibilityLabel: 'رمز الاقتران {{code}}',
      inputAccessibilityLabel: 'حقل رمز الاقتران',
    },
    permissions: {
      ...ar.permissions,
      title: 'أذونات الوصول',
      subtitle: 'اسمح بهذه الأذونات لتفعيل الكاميرا والصوت وتنبيهات السلامة.',
      cameraReason: 'الكاميرا مطلوبة لاكتشاف الأشياء والقراءة.',
      microphoneReason: 'الميكروفون مطلوب للأوامر الصوتية والمكالمات.',
      locationReason: 'الموقع مطلوب للتنبيهات والملاحة.',
      requestOne: 'السماح ب {{permission}}',
      grantAll: 'السماح للجميع',
      continueToApp: 'متابعة',
      allGranted: 'تم منح الأذونات.',
      saved: 'تم حفظ الأذونات.',
    },
    onboarding: {
      ...ar.onboarding,
      languageSubtitle: 'يمكنك تغييرها لاحقا من الإعدادات.',
      languagePrompt: 'اختر لغتك للمتابعة.',
      languageOptionHint: 'اختر هذه اللغة',
      languageSelected: 'تم اختيار {{language}}',
      modeSubtitle: 'اختر التجربة المناسبة لاحتياجاتك.',
      modePrompt: 'اختر وضع الاستخدام.',
      modeOptionHint: 'اختر هذا الوضع',
      modeActivated: 'تم تفعيل {{mode}}',
    },
  },
} as const;

export function isSupportedLanguage(value: unknown): value is LanguageCode {
  return supportedLanguages.includes(value as LanguageCode);
}

function getByPath(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((current, segment) => {
    if (current && typeof current === 'object' && segment in current) {
      return (current as Record<string, unknown>)[segment];
    }

    return undefined;
  }, source);
}

function interpolate(value: string, options?: TranslationOptions): string {
  if (!options) {
    return value;
  }

  return value.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, token: string) => {
    const replacement = options[token];
    return replacement === null || replacement === undefined ? '' : String(replacement);
  });
}

export function hasTranslationKey(key: string, language: LanguageCode = 'en'): boolean {
  return (
    getByPath(translations[language], key) !== undefined ||
    getByPath(translations.en, key) !== undefined
  );
}

export function translate(
  key: string,
  language: LanguageCode = 'en',
  options?: TranslationOptions
): string {
  const requestedLanguage = options?.lng ?? language;
  const safeLanguage = isSupportedLanguage(requestedLanguage) ? requestedLanguage : 'en';
  const value =
    getByPath(translations[safeLanguage], key) ??
    getByPath(translations.en, key) ??
    options?.defaultValue;

  if (typeof value === 'string') {
    return interpolate(value, options);
  }

  if (value === undefined || value === null) {
    return key;
  }

  return String(value);
}
