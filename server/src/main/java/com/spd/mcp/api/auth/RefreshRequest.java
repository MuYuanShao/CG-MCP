package com.spd.mcp.api.auth;

public record RefreshRequest(String refreshToken, String expectedAccountId) {}
