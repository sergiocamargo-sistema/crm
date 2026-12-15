import { inject } from '@angular/core';
import { NavigationRecoveryService } from './core/services/navigation-recovery.service';
import { BACKEND_PROVIDERS } from './core/backend/providers';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import {
  provideRouter,
  withComponentInputBinding,
  withInMemoryScrolling,
  withNavigationErrorHandler,
} from '@angular/router';

import { routes } from './app.routes';
import { AUTH_REPOSITORY } from './core/repositories/auth.repository';
import { FirebaseAuthRepository } from './core/repositories/firebase-auth.repository';
import { POSTAL_CODE_REPOSITORY } from './shared/repositories/postal-code.repository';
import { ViaCepPostalCodeRepository } from './core/repositories/via-cep-postal-code.repository';

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: POSTAL_CODE_REPOSITORY, useExisting: ViaCepPostalCodeRepository },
    { provide: AUTH_REPOSITORY, useClass: FirebaseAuthRepository },
    ...BACKEND_PROVIDERS,
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withNavigationErrorHandler((error) => inject(NavigationRecoveryService).handle(error)),
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }),
    ),
  ],
};
