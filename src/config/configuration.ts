export default () => ({
  port: process.env.PORT,
  postgres: {
    host: process.env.POSTGRES_HOST,
    port: process.env.POSTGRES_PORT,
    username: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    database: process.env.POSTGRES_DB,
  },
  session: {
    secret: process.env.SESSION_SECRET,
    maxAge: 1000 * 60 * 60 * 24 * 1,
    domain: process.env.SESSION_DOMAIN,
  },
  redis: {
    host: process.env.REDIS_HOST,
    port: process.env.REDIS_PORT,
    password: process.env.REDIS_PASSWORD,
  },
  uploadPath: process.env.UPLOAD_PATH,
  nodeEnv: process.env.NODE_ENV,
  admin: {
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  },
  email: {
    host: process.env.MAIL_HOST,
    port: process.env.MAIL_PORT,
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
  supabase: {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_KEY,
    bucket: process.env.SUPABASE_BUCKET,
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID,
  },
  appStore: {
    keyId: process.env.APP_STORE_KEY_ID,
    issuerId: process.env.APP_STORE_ISSUER_ID,
    appId: process.env.APP_STORE_APP_ID,
    privateKey: process.env.APP_STORE_PRIVATE_KEY,
  },
  wipay: {
    enabled: process.env.WIPAY_ENABLED,
    apiUrl: process.env.WIPAY_API_URL,
    clientId: process.env.WIPAY_CLIENT_ID,
    clientSecret: process.env.WIPAY_CLIENT_SECRET,
    callbackUrl: process.env.WIPAY_CALLBACK_URL,
    returnUrl: process.env.WIPAY_RETURN_URL,
    paymentMethodName: process.env.WIPAY_PAYMENT_METHOD_NAME,
    paymentWindowMinutes: process.env.WIPAY_PAYMENT_WINDOW_MINUTES,
    attemptTtlMinutes: process.env.WIPAY_ATTEMPT_TTL_MINUTES,
    unansweredWindowMinutes: process.env.WIPAY_UNANSWERED_WINDOW_MINUTES,
  },
  firebase: {
    serviceAccount: process.env.FIREBASE_SERVICE_ACCOUNT,
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  },
});
