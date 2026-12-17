package com.spd.mcp.api.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.spd.mcp.api.common.BusinessException;
import java.util.Set;
import org.junit.jupiter.api.Test;

class AuthTokenServiceTest {
  @Test
  void issuesAndVerifiesSignedToken() {
    AuthTokenService service = new AuthTokenService("secret", 3600, 604800);

    String token = service.issue(1L, "admin", "admin", Set.of("refunds:create"));
    AuthenticatedUser user = service.verify(token);

    assertThat(user.username()).isEqualTo("admin");
    assertThat(user.tenantId()).isEqualTo(1L);
    assertThat(user.role()).isEqualTo("admin");
    assertThat(user.permissions()).contains("refunds:create");
  }

  @Test
  void existingAccessTokenStopsWorkingAfterPasswordResetOrAccountDeactivation() {
    AuthTokenService service = new AuthTokenService("secret", 3600, 604800);
    AuthRepository accounts = org.mockito.Mockito.mock(AuthRepository.class);
    var account = new UserAccount(2L, 1L, "member", "old-hash", "Member", "supplier_member", 0);
    String token = service.bindAccount(service.issue(1L, "member", "supplier_member", Set.of()), account);
    org.mockito.Mockito.when(accounts.findActiveUser(1L, "member")).thenReturn(
        java.util.Optional.of(account),
        java.util.Optional.of(new UserAccount(2L, 1L, "member", "new-hash", "Member", "supplier_member", 0)),
        java.util.Optional.empty());
    assertThat(service.verifyAccount(token, accounts).username()).isEqualTo("member");
    assertThatThrownBy(() -> service.verifyAccount(token, accounts)).isInstanceOf(BusinessException.class);
    assertThatThrownBy(() -> service.verifyAccount(token, accounts)).isInstanceOf(BusinessException.class);
  }

  @Test
  void changingAccountVersionInvalidatesAccessTokensEvenWithAnUnchangedPassword() {
    AuthTokenService service = new AuthTokenService("secret", 3600, 604800);
    AuthRepository accounts = org.mockito.Mockito.mock(AuthRepository.class);
    var oldAccount = new UserAccount(2L, 1L, "member", "same-hash", "Member", "supplier_member", 0);
    var changedAccount = new UserAccount(2L, 1L, "member", "same-hash", "Member", "supplier_member", 1);
    String token = service.issue(1L, "member", "supplier_member", Set.of());
    org.mockito.Mockito.when(accounts.findActiveUser(1L, "member")).thenReturn(java.util.Optional.of(changedAccount));
    assertThatThrownBy(() -> service.verifyAccount(service.bindAccount(token, oldAccount), accounts))
        .isInstanceOf(BusinessException.class);
    assertThat(service.verifyAccount(service.bindAccount(token, changedAccount), accounts).username()).isEqualTo("member");
  }

  @Test
  void rejectsTamperedToken() {
    AuthTokenService service = new AuthTokenService("secret", 3600, 604800);
    String token = service.issue(1L, "admin", "admin", Set.of("refunds:create"));

    assertThatThrownBy(() -> service.verify(token + "x"))
        .isInstanceOf(BusinessException.class)
        .hasMessage("登录凭证无效");
  }

  @Test
  void rejectsMalformedTokenAsBusinessError() {
    AuthTokenService service = new AuthTokenService("secret", 3600, 604800);

    assertThatThrownBy(() -> service.verify("not-base64.signature"))
        .isInstanceOf(BusinessException.class)
        .hasMessage("登录凭证无效");
  }
}
