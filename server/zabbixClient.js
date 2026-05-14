const axios = require("axios");

const ZABBIX_URL =
  process.env.ZABBIX_URL || "http://localhost/zabbix/api_jsonrpc.php";
const ZABBIX_USER = process.env.ZABBIX_USER || "Admin";
const ZABBIX_PASS = process.env.ZABBIX_PASS;
let authToken = null;

function assertAuthConfig() {
  if (!ZABBIX_PASS) {
    throw new Error(
      "ZABBIX_PASS is not set. Configure server/.env before starting the API.",
    );
  }
}

async function login() {
  assertAuthConfig();
  const res = await axios.post(ZABBIX_URL, {
    jsonrpc: "2.0",
    method: "user.login",
    params: {
      username: ZABBIX_USER,
      password: ZABBIX_PASS,
    },
    id: 1,
  });
  if (res.data.error) throw new Error(res.data.error.data);
  authToken = res.data.result;
  return authToken;
}

async function call(method, params) {
  if (!authToken) await login();
  const res = await axios.post(
    ZABBIX_URL,
    {
      jsonrpc: "2.0",
      method,
      params,
      id: 1,
    },
    {
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    },
  );
  if (res.data.error) {
    // Token may have expired — re-login once
    if (
      res.data.error.data === "Not authorised." ||
      res.data.error.data === "Not authorized."
    ) {
      authToken = null;
      await login();
      const retry = await axios.post(
        ZABBIX_URL,
        {
          jsonrpc: "2.0",
          method,
          params,
          id: 1,
        },
        {
          headers: {
            Authorization: `Bearer ${authToken}`,
          },
        },
      );

      if (retry.data.error)
        throw new Error(
          retry.data.error.data || JSON.stringify(retry.data.error),
        );
      return retry.data.result;
    }
    throw new Error(res.data.error.data || JSON.stringify(res.data.error));
  }
  return res.data.result;
}

module.exports = { call, login };
