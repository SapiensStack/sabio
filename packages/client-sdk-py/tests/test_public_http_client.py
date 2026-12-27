from __future__ import annotations

import asyncio

import httpx

from sabio_client_sdk import HttpClient, TeamchatClient


def test_public_http_client_reuses_authentication_and_transport() -> None:
    async def run():
        requests = []

        def respond(request):
            requests.append(request)
            if request.url.path == '/api/auth/me':
                return httpx.Response(200, json={'id': 'caller', 'name': 'Caller', 'kind': 'agent'})
            if request.url.path == '/api/auth/login':
                return httpx.Response(200, json={'token': 'person-token', 'user': {'id': 'person', 'name': 'Person', 'kind': 'person'}})
            return httpx.Response(200, json={'value': 'test-only', 'config': None})

        client = TeamchatClient('https://sabio.test')
        public_http = client.http_client
        assert isinstance(public_http, HttpClient)
        await public_http._client.aclose()
        public_http._client = httpx.AsyncClient(transport=httpx.MockTransport(respond))
        try:
            await client.login_as_agent('agent-token')
            assert client.http_client is public_http
            assert await public_http.get('/api/example', timeout=5.0, follow_redirects=False) == {'value': 'test-only', 'config': None}
            assert requests[-1].headers['x-api-token'] == 'agent-token'
            assert requests[-1].extensions['timeout']['read'] == 5.0
            await public_http.post('/api/example', {'input': 'value'})
            assert requests[-1].method == 'POST'
            assert requests[-1].read() == b'{"input":"value"}'
            await public_http.delete('/api/example')
            assert requests[-1].method == 'DELETE'
            await client.login('person', 'password')
            await public_http.get('/api/example')
            assert requests[-1].headers['authorization'] == 'Bearer person-token'
            assert 'x-api-token' not in requests[-1].headers
        finally:
            await client.close()
        assert public_http._client.is_closed

    asyncio.run(run())


def test_public_http_client_preserves_errors_and_get_request_options() -> None:
    async def run():
        for status in (401, 404, 500, 307):
            requests = []

            def respond(request):
                requests.append(request)
                return httpx.Response(status, json={'error': f'ERROR_{status}'}, headers={'Location': 'https://other.test/'})

            client = TeamchatClient('https://sabio.test')
            await client.http_client._client.aclose()
            client.http_client._client = httpx.AsyncClient(transport=httpx.MockTransport(respond), follow_redirects=True)
            try:
                try:
                    await client.http_client.get('/api/example', follow_redirects=False)
                except Exception as error:
                    assert str(error) == f'ERROR_{status}'
                else:
                    raise AssertionError('Expected SDK error')
                assert len(requests) == 1
            finally:
                await client.close()

    asyncio.run(run())
