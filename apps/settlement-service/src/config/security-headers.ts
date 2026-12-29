import helmet from 'helmet';

// Rules for the browser. This service has only JSON and the Swagger page, so
// nobody needs it in a frame, and scripts come only from here
export const securityHeaders = () =>
  helmet({
    contentSecurityPolicy: {
      directives: {
        frameAncestors: ["'none'"],
        // the local setup has no https, with this Swagger would not load
        upgradeInsecureRequests: null,
      },
    },
    frameguard: { action: 'deny' },
    // belongs to the server which has the certificate
    strictTransportSecurity: false,
  });
