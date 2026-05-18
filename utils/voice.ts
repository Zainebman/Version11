import * as Speech from 'expo-speech';

const LANG_CODE: Record<string, string> = {
  en: 'en-US',
  fr: 'fr-FR',
  ar: 'ar-SA', // Forced for Android/Samsung
};

let arabicVoiceIdentifier: string | null = null;

export const initVoices = async (): Promise<void> => {
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    
    // Nlawjou 3la sout Google Arabe
    const google = voices.find(
      (v) => v.language.startsWith('ar') && v.identifier.toLowerCase().includes('google')
    );
    const any = voices.find((v) => v.language.startsWith('ar'));

    arabicVoiceIdentifier = google?.identifier ?? any?.identifier ?? null;
    console.log('Voice ID detected:', arabicVoiceIdentifier);
  } catch (e) {
    console.log('Init voices error:', e);
  }
};

export const speak = async (text: string, lang: string): Promise<void> => {
  // 1. N-saktou ay sout 9dim
  await Speech.stop();

  // 2. Ken l-arbi mahouch m-initialisé, n-jarrbou n-initiw
  if (lang === 'ar' && !arabicVoiceIdentifier) {
    await initVoices();
  }

  // 3. El configuration mta3 el "speak"
  const options: Speech.SpeechOptions = {
    language: LANG_CODE[lang] ?? 'fr-FR',
    rate: 0.85,
    pitch: 1.0,
    onError: (err) => {
      console.error('Speech error:', err);
      // Fallback: ken l-arbi t-blokka, ya9ra bel français bech ma yo93edch saket
      Speech.speak(text, { language: 'fr-FR', rate: 0.85 });
    },
  };

  // 4. Ken l9ina ID mta3 sout arbi, n-zidouh. 
  // Ken mal9inech, options.language ('ar-SA') taw tsallekha wa7dha
  if (lang === 'ar' && arabicVoiceIdentifier) {
    options.voice = arabicVoiceIdentifier;
  }

  Speech.speak(text, options);
};