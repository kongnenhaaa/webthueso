using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using gsm.Services;

string phase = args.FirstOrDefault() ?? "publish";
using var client = ToolGsmWebTransport.CreateClient();
string machine = await ToolGsmWebTransport.GetMachineIdAsync();
string database = FirebaseService.DatabaseUrl;
async Task Put(string path, object value)
{
    using var content = new StringContent(JsonSerializer.Serialize(value), Encoding.UTF8, "application/json");
    using var response = await client.PutAsync(database + path + ".json", content);
    response.EnsureSuccessStatusCode();
}
if (phase == "publish")
{
    await Put($"machines/{machine}/ports", new Dictionary<string, object> { ["COM1"] = new { phone = "0977000001", status = "online", serial = "probe-sim", network = "TEST" } });
    await Put($"machines/{machine}/server_status", new { machineId = machine, lastSync = new Dictionary<string, string> { [".sv"] = "timestamp" } });
    using var snapshot = JsonDocument.Parse(await client.GetStringAsync(database + $"machines/{machine}/ports.json"));
    if (snapshot.RootElement.GetProperty("COM1").GetProperty("phone").GetString() != "0977000001") throw new Exception("Snapshot mismatch");
    Console.WriteLine("Transport publish verified");
}
else if (phase == "execute")
{
    string commandId = Environment.GetEnvironmentVariable("PROBE_COMMAND_ID") ?? throw new Exception("Missing command ID");
    using var request = new HttpRequestMessage(HttpMethod.Get, database + $"commands/{commandId}.json");
    request.Headers.Add("X-Firebase-ETag", "true");
    using var response = await client.SendAsync(request); response.EnsureSuccessStatusCode();
    var command = JsonNode.Parse(await response.Content.ReadAsStringAsync())!.AsObject();
    var etag = response.Headers.ETag?.Tag ?? throw new Exception("Missing ETag");
    command["status"] = "running";
    using var claim = new HttpRequestMessage(HttpMethod.Put, database + $"commands/{commandId}.json") { Content = new StringContent(command.ToJsonString(), Encoding.UTF8, "application/json") };
    claim.Headers.TryAddWithoutValidation("if-match", etag);
    using var claimed = await client.SendAsync(claim); claimed.EnsureSuccessStatusCode();
    if (!await ToolGsmWebTransport.AuthorizeAsync(commandId)) throw new Exception("Execution was not authorized");
    long at = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    var sms = new { action = "sms-event", portId = "COM1", phone = "0977000001", sender = "TEST", otp = "234567", content = "Ma xac nhan 234567", at };
    await ToolGsmWebTransport.PostAsync(sms); await ToolGsmWebTransport.PostAsync(sms);
    await ToolGsmWebTransport.PostAsync(new { action = "sms-event", portId = "COM1", phone = "0977000001", sender = "TEST", content = "Tin nhan thu hai", at = at + 1 });
    command["status"] = "otp_received"; command["otp"] = "234567"; command["otpContent"] = "Ma xac nhan 234567"; command["updatedAt"] = at;
    await Put($"command_results/{commandId}", command);
    using var delete = await client.DeleteAsync(database + $"commands/{commandId}.json"); delete.EnsureSuccessStatusCode();
    Console.WriteLine("Transport claim, authorization, inbox events and result verified");
}

namespace gsm.Services
{
    internal static class FirebaseService { internal const string DatabaseUrl = "https://toolweb-c7702-default-rtdb.firebaseio.com/"; }
    internal sealed class TestSettings { internal string InstallationId => "test-installation"; }
    internal static class SettingsService { internal static TestSettings Current { get; } = new(); }
    internal static class FirebaseMachineIdentity { internal static string GetDeviceScopedInstallationId(string _) => new('a', 64); }
}
