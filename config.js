// Public settings for the website and /admin. Same two values as the app's .env (both are public by design;
// the data is protected on the server). Never put the service_role key here.
window.SC_CONFIG = {
  supabaseUrl: 'https://mvlogjlcshcpuoiimzsf.supabase.co',      // e.g. https://xxxx.supabase.co
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im12bG9namxjc2hjcHVvaWltenNmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3ODI0OTcsImV4cCI6MjExMzM1ODQ5N30.ItBM__fFrd7BgqZ49h2SsR16OLs5qPUL5wl5k8zOpfY',  // the "anon public" key
  supportEmail: 'ideavire@gmail.com',
  playStoreUrl: 'https://play.google.com/store/apps/details?id=com.slapcontest.app',
};
