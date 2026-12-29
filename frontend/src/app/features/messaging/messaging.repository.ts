import type { BrowserMessagingOperations } from '../../domain/contracts/browser-messaging';
import { InjectionToken } from '@angular/core';
import type { MessagingOperations } from '../../domain/contracts/messaging';

export const MESSAGING_REPOSITORY = new InjectionToken<
  MessagingOperations & BrowserMessagingOperations
>('MessagingRepository');
