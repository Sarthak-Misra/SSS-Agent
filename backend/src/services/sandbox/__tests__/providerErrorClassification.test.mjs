import assert from 'node:assert/strict';
import test from 'node:test';
import { ExternalServiceConnectivityService } from '../externalServiceConnectivityService.js';

test('Brevo HTTP 401 with unrecognised IPv4 classifies as IP_NOT_AUTHORIZED with IP and link', () => {
  const res = ExternalServiceConnectivityService.classifyProviderHttpError({
    provider: 'brevo',
    httpStatus: 401,
    message: 'We have detected you are using an unrecognised IP address 203.0.113.42. If you performed this action make sure to add the new IP address in this link: https://app.brevo.com/security/authorised_ips',
  });
  assert.equal(res.errorCode, 'IP_NOT_AUTHORIZED');
  assert.equal(res.status, 'IP Not Authorized');
  assert.equal(res.rejectedIp, '203.0.113.42');
  assert.equal(res.settingsUrl, 'https://app.brevo.com/security/authorised_ips');
  assert.match(res.recommendedResolution, /203\.0\.113\.42/);
  assert.match(res.recommendedResolution, /authorised_ips/);
  assert.match(res.recommendedResolution, /do not replace/i);
});

test('Brevo HTTP 401 with unrecognised IPv6 classifies as IP_NOT_AUTHORIZED', () => {
  const res = ExternalServiceConnectivityService.classifyProviderHttpError({
    provider: 'brevo',
    httpStatus: 401,
    message: 'We have detected you are using an unrecognised IP address 2409:40d0:1234:5678::1. Add it in https://app.brevo.com/security/authorised_ips',
  });
  assert.equal(res.errorCode, 'IP_NOT_AUTHORIZED');
  assert.equal(res.rejectedIp, '2409:40d0:1234:5678::1');
});

test('Brevo HTTP 401 with expired message classifies as API_KEY_EXPIRED', () => {
  const res = ExternalServiceConnectivityService.classifyProviderHttpError({
    provider: 'brevo',
    httpStatus: 401,
    message: 'API key has expired',
  });
  assert.equal(res.errorCode, 'API_KEY_EXPIRED');
});

test('Brevo HTTP 401 with revoked message classifies as API_KEY_REVOKED', () => {
  const res = ExternalServiceConnectivityService.classifyProviderHttpError({
    provider: 'brevo',
    httpStatus: 401,
    message: 'API key has been revoked',
  });
  assert.equal(res.errorCode, 'API_KEY_REVOKED');
});

test('Brevo HTTP 401 with invalid key classifies as INVALID_API_KEY', () => {
  const res = ExternalServiceConnectivityService.classifyProviderHttpError({
    provider: 'brevo',
    httpStatus: 401,
    message: 'Key not found',
  });
  assert.equal(res.errorCode, 'INVALID_API_KEY');
});

test('HTTP 403 with IP restriction classifies as IP_NOT_AUTHORIZED', () => {
  const res = ExternalServiceConnectivityService.classifyProviderHttpError({
    provider: 'stripe',
    httpStatus: 403,
    message: 'IP address 198.51.100.7 is not authorized for this key',
  });
  assert.equal(res.errorCode, 'IP_NOT_AUTHORIZED');
  assert.equal(res.rejectedIp, '198.51.100.7');
});

test('HTTP 429 classifies as RATE_LIMITED', () => {
  const res = ExternalServiceConnectivityService.classifyProviderHttpError({
    provider: 'brevo',
    httpStatus: 429,
    message: 'Too many requests',
  });
  assert.equal(res.errorCode, 'RATE_LIMITED');
});
