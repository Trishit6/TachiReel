# Clerk production checklist

The current Clerk development keys are expected on the `*.vercel.app` site.
Do not replace them until the production domain and Clerk instance are ready.

- [ ] Buy a domain and attach it to the Vercel project.
- [ ] Create a Clerk production instance. It starts with no users; clone the
  development instance settings if desired.
- [ ] Set the production `pk_live` and `sk_live` keys in Vercel production
  environment variables. Keep test keys for Preview and Development.
- [ ] Update the production Convex auth configuration to the production Clerk
  Frontend API URL, and recreate the `convex` JWT template in the production
  Clerk instance.
- [ ] Update Clerk webhook endpoints and signing secrets.
- [ ] Configure Google and other social OAuth providers with credentials you
  own.
- [ ] Add the production domain to Clerk's allowed domains and redirect URLs.
- [ ] Register the mobile app in Clerk with its bundle ID/package name and
  signing fingerprints.
- [ ] Deploy Convex with the production auth configuration, then redeploy
  Vercel.
- [ ] Test sign-up, sign-in, sign-out, and an authenticated Convex call.
- [ ] Decide how to migrate users; users do not copy between Clerk instances.
