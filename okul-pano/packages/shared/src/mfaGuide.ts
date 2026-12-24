/** İki adımlı doğrulamanın kısa kullanımı: Güvenlik sayfasında satırın altında açılır (panel ve mobil aynı metni kullanır) */
export function mfaGuide(surface: 'web' | 'phone') {
  return {
    title: 'Nasıl kullanılır?',
    steps: [
      { key: 'app', title: '1. Uygulamayı kurun', text: 'Telefonunuza Google Authenticator ya da Microsoft Authenticator indirin.' },
      {
        key: 'add',
        title: '2. Hesabı ekleyin',
        // Aynı telefonda QR kod okutulamaz; kurulum ekranında "Doğrulayıcı uygulamada aç" düğmesi var
        text: surface === 'web' ? 'Uygulamada "+" simgesine dokunup ekrandaki QR kodu okutun.' : 'Kurulum ekranında "Doğrulayıcı uygulamada aç" düğmesine dokunun.',
      },
      { key: 'code', title: '3. Girişte kodu yazın', text: 'Şifreden sonra uygulamadaki 6 haneli kodu yazın. Kod 30 saniyede bir değişir.' },
    ] as const,
    lost: { title: 'Telefonunuz kaybolursa', text: `kurulumun sonunda verilen yedek kodlardan biriyle girersiniz. "Bu ${surface === 'web' ? 'cihazı' : 'telefonu'} 30 gün hatırla" seçilirse o ${surface === 'web' ? 'cihazda' : 'telefonda'} 30 gün kod sorulmaz.` },
  };
}
