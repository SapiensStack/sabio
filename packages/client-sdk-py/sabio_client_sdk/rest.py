"""
TeamChat HTTP 客户端
对标 TS SDK 的 http.ts

支持两种认证模式：
- jwt: Authorization: Bearer <token>（person 登录）
- api-token: x-api-token: <token>（agent 登录）
"""
from __future__ import annotations

from typing import Any, Optional

import httpx


class HttpClient:
    def __init__(self, base_url: str, timeout: float = 30.0) -> None:
        self._base_url = base_url.rstrip("/")
        self._auth_headers: dict[str, str] = {}
        self._runtime_headers: dict[str, str] = {}
        self._client = httpx.AsyncClient(timeout=timeout, follow_redirects=True)

    def set_jwt(self, token: Optional[str]) -> None:
        if token:
            self._auth_headers = {"Authorization": f"Bearer {token}"}
        else:
            self._auth_headers = {}

    def set_api_token(self, token: Optional[str]) -> None:
        if token:
            self._auth_headers = {"x-api-token": token}
        else:
            self._auth_headers = {}

    def set_runtime(self, runtime: Optional[str], version: Optional[str]) -> None:
        """设置运行时信息，agent 请求时自动带入 x-runtime / x-runtime-version header"""
        headers: dict[str, str] = {}
        if runtime:
            headers["x-runtime"] = runtime
        if version:
            headers["x-runtime-version"] = version
        self._runtime_headers = headers

    async def _request(
        self,
        method: str,
        path: str,
        body: Any = None,
        params: dict[str, str] | None = None,
        **options: Any,
    ) -> Any:
        headers = {"Content-Type": "application/json", **self._auth_headers, **self._runtime_headers}
        url = f"{self._base_url}{path}"

        response = await self._client.request(
            method,
            url,
            headers=headers,
            json=body,
            params=params,
            **options,
        )

        if not response.is_success:
            message = f"HTTP {response.status_code}"
            try:
                err = response.json()
                if isinstance(err, dict) and err.get("error"):
                    message = err["error"]
            except Exception:
                pass
            raise Exception(message)

        return response.json() if response.content else None

    async def get(self, path: str, params: dict[str, str] | None = None, **options: Any) -> Any:
        return await self._request("GET", path, params=params, **options)

    async def post(self, path: str, body: Any = None) -> Any:
        return await self._request("POST", path, body=body)

    async def post_multipart(
        self,
        path: str,
        *,
        data: dict[str, str],
        files: dict[str, tuple[str, bytes, str]],
    ) -> Any:
        """发送 multipart/form-data，httpx 负责生成 boundary。"""
        url = f"{self._base_url}{path}"
        headers = {**self._auth_headers, **self._runtime_headers}
        response = await self._client.post(url, headers=headers, data=data, files=files)
        if not response.is_success:
            message = f"HTTP {response.status_code}"
            try:
                error = response.json()
                if isinstance(error, dict) and error.get("error"):
                    message = error["error"]
            except Exception:
                pass
            raise Exception(message)
        return response.json() if response.content else None

    async def delete(self, path: str) -> Any:
        return await self._request("DELETE", path)

    async def close(self) -> None:
        await self._client.aclose()
