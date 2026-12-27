// WebView2 keeps all site state in an app-specific local profile. IPC exports public fields only.
using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal class ScoreBrowser : Form
{
    const long Limit = 512L * 1024 * 1024;
    readonly string profile, directory, inspect, catalog;
    readonly JavaScriptSerializer json = new JavaScriptSerializer {MaxJsonLength=16*1024*1024};
    readonly Label heading = new Label(), address = new Label();
    readonly Panel bar = new Panel();
    CoreWebView2Environment environment;
    WebView2 view;
    Transfer active;
    bool exiting, shown;
    protected override bool ShowWithoutActivation { get { return !shown; } }

    public class Job
    {
        public string fileId { get; set; }
        public string filename { get; set; }
        public string title { get; set; }
        public string token { get; set; }
        public string catalogUrl { get; set; }
        public bool interactive { get; set; }
    }

    sealed class Transfer
    {
        internal Job job;
        internal string path, url, fields;
        internal bool IsCatalog { get { return job.catalogUrl!=null; } }
        internal ulong navigation;
        internal bool loaded, clicked, download, offeredSave, fileRequest;
        internal DateTime started = DateTime.UtcNow, loadedAt, lastProgress = DateTime.UtcNow;
        internal TaskCompletionSource<string> result = new TaskCompletionSource<string>();
        internal CoreWebView2DownloadOperation operation;
    }

    [STAThread]
    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        Console.InputEncoding = new UTF8Encoding(false);
        try {
            if (args.Length == 1 && args[0] == "--version") {
                Console.WriteLine("WebView2 " + CoreWebView2Environment.GetAvailableBrowserVersionString());
                return 0;
            }
            if (args.Length != 2) return 2;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new ScoreBrowser(Path.GetFullPath(args[0]), Path.GetFullPath(args[1])));
            return 0;
        } catch (Exception ex) {
            Console.Error.WriteLine(ex.GetType().Name);
            return 1;
        }
    }

    ScoreBrowser(string profile, string directory)
    {
        this.profile = profile;
        this.directory = directory;
        using (var reader = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("landing.js")))
            inspect = reader.ReadToEnd();
        using (var reader = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("catalog.js")))
            catalog = reader.ReadToEnd();
        Text = "RhinE   /   IMSLP  总谱下载";
        ClientSize = new Size(960,710);
        MinimumSize = new Size(730,510);
        StartPosition = FormStartPosition.Manual;
        Font = new Font("Microsoft YaHei UI",10);
        bar.Dock = DockStyle.Top;
        bar.Height = 86;
        bar.BackColor = Color.FromArgb(28,37,44);
        heading.SetBounds(20,11,605,30);
        address.SetBounds(20,45,615,27);
        heading.AutoEllipsis = address.AutoEllipsis = true;
        heading.ForeColor = Color.White;
        address.ForeColor = Color.FromArgb(191,215,220);
        bar.Controls.Add(heading);
        bar.Controls.Add(address);
        bar.Width = ClientSize.Width;
        heading.Anchor = address.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
        var later = new Button {Text="稍后处理",Width=124,Height=36,Top=24,Left=bar.Width-144,
            Anchor=AnchorStyles.Right | AnchorStyles.Top,BackColor=Color.White,FlatStyle=FlatStyle.Flat};
        var resume = new Button {Text="返回 IMSLP",Width=138,Height=36,Top=24,Left=bar.Width-295,
            Anchor=AnchorStyles.Right | AnchorStyles.Top,BackColor=Color.FromArgb(170,222,207),FlatStyle=FlatStyle.Flat};
        later.Click += delegate { Finish(active,"waiting"); };
        resume.Click += delegate {
            if (active!=null && !active.download) {
                active.clicked = false;
                view.CoreWebView2.Navigate(active.url);
            }
        };
        bar.Controls.Add(later);
        bar.Controls.Add(resume);
        Controls.Add(bar);
        Conceal();
        FormClosing += delegate(object sender,FormClosingEventArgs e) {
            if (!exiting && e.CloseReason == CloseReason.UserClosing) {
                e.Cancel = true;
                Finish(active,"waiting");
            }
        };
        Shown += async delegate { await RunAsync(); };
    }

    void Conceal()
    {
        shown = false;
        Opacity = 0;
        ShowInTaskbar = false;
        Location = new Point(-32000,-32000);
    }

    void Send(object value)
    {
        Console.WriteLine(json.Serialize(value));
        Console.Out.Flush();
    }

    bool Current(Transfer t) { return t!=null && active==t && !t.result.Task.IsCompleted; }
    void Finish(Transfer t,string state)
    {
        if (Current(t)) t.result.TrySetResult(state);
    }

    void NeedUser(Transfer t)
    {
        if (!Current(t) || shown) return;
        if (!t.job.interactive) { Finish(t,"waiting"); return; }
        shown = true;
        heading.Text = "IMSLP 验证后自动继续本批任务  ·  " + t.job.title;
        ShowInTaskbar = true;
        CenterToScreen();
        Opacity = 1;
        Activate();
        Send(new {state="interactive"});
    }

    static bool Official(string url)
    {
        Uri u;
        return Uri.TryCreate(url,UriKind.Absolute,out u) && u.Scheme=="https" && u.Port==443 &&
            u.UserInfo.Length==0 && (u.IdnHost=="imslp.org" || u.IdnHost.EndsWith(".imslp.org",StringComparison.OrdinalIgnoreCase));
    }

    static string Canonical(string name)
    {
        return Uri.UnescapeDataString(name).Replace(' ','_').Normalize(NormalizationForm.FormC);
    }

    static bool Selected(Transfer t,string url)
    {
        if (t.IsCatalog || !Official(url)) return false;
        string name = Canonical(Path.GetFileName(new Uri(url).AbsolutePath));
        if (!name.EndsWith(".pdf",StringComparison.OrdinalIgnoreCase)) return false;
        string expected = Canonical(t.job.filename);
        // Mirrors normally prefix the posted filename with the public IMSLP catalogue ID.
        return name.Equals(expected,StringComparison.OrdinalIgnoreCase) ||
               name.StartsWith("IMSLP"+t.job.fileId+"-",StringComparison.OrdinalIgnoreCase);
    }

    async Task RunAsync()
    {
        try {
            environment = await CoreWebView2Environment.CreateAsync(null,profile);
            while (true) {
                string input = await Task.Run(() => Console.ReadLine());
                if (input==null || input=="quit") break;
                var job = json.Deserialize<Job>(input);
                if (!Regex.IsMatch(job.token,"^[a-f0-9]{32}$")) throw new InvalidDataException();
                if (job.catalogUrl!=null) {
                    if (!Official(job.catalogUrl)) throw new InvalidDataException();
                    var page=new Uri(job.catalogUrl);
                    if (!(page.AbsolutePath.StartsWith("/wiki/") ||
                        (page.AbsolutePath=="/index.php" && Uri.UnescapeDataString(page.Query).Contains("Category:"))))
                        throw new InvalidDataException();
                } else if (!Regex.IsMatch(job.fileId,@"^[1-9][0-9]{0,9}$") ||
                    !job.filename.EndsWith(".pdf",StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                active = new Transfer {job=job,path=Path.Combine(directory,job.token+".pdf"),
                    url=job.catalogUrl??("https://imslp.org/wiki/Special:ImagefromIndex/"+job.fileId)};
                string outcome;
                try { outcome = await Fetch(active); }
                catch (Exception ex) { Console.Error.WriteLine(ex.GetType().Name); outcome="failed"; }
                if (active.operation!=null && active.operation.State==CoreWebView2DownloadState.InProgress)
                    active.operation.Cancel();
                string fields=active.fields;
                active = null;
                if (shown) Conceal();
                Send(new {state=outcome,token=job.token,fields=fields});
            }
        } catch (Exception ex) {
            Console.Error.WriteLine(ex.GetType().Name);
            Send(new {state="unavailable"});
        } finally {
            exiting=true;
            Close();
        }
    }

    async Task<string> Fetch(Transfer t)
    {
        var previous = view;
        var current = new WebView2 {Dock=DockStyle.Fill,AllowExternalDrop=false};
        Controls.Add(current);
        current.BringToFront();
        await current.EnsureCoreWebView2Async(environment);
        // Keep one controller alive across jobs so session-only cookies survive within a batch.
        view = current;
        if (previous!=null) previous.Dispose();
        var web = current.CoreWebView2;
        web.Settings.AreDevToolsEnabled = false;
        web.Settings.AreHostObjectsAllowed = false;
        web.Settings.IsWebMessageEnabled = false;
        web.Settings.IsPasswordAutosaveEnabled = false;
        web.Settings.IsGeneralAutofillEnabled = false;
        web.Settings.AreDefaultContextMenusEnabled = false;
        web.Settings.AreDefaultScriptDialogsEnabled = false;
        web.Settings.IsStatusBarEnabled = false;
        web.PermissionRequested += (s,e) => e.State=CoreWebView2PermissionState.Deny;
        web.NavigationStarting += (s,e) => {
            if (!Current(t) || !Official(e.Uri)) { e.Cancel=true; Finish(t,"blocked"); return; }
            var u = new Uri(e.Uri);
            if (u.AbsolutePath.StartsWith("/wiki/Special:ImagefromIndex/", StringComparison.OrdinalIgnoreCase)
                && !u.AbsolutePath.Equals("/wiki/Special:ImagefromIndex/"+t.job.fileId,StringComparison.OrdinalIgnoreCase)) {
                e.Cancel=true;
                return;
            }
            address.Text = "https://" + u.IdnHost + "   ·   稍后处理会保留任务，其他作品继续";
            t.loaded=false;
            t.navigation=e.NavigationId;
            t.fileRequest=u.AbsolutePath.EndsWith(".pdf",StringComparison.OrdinalIgnoreCase);
        };
        web.NewWindowRequested += (s,e) => {
            e.Handled=true;
            string destination=e.Uri;
            if (Current(t) && Official(destination))
                BeginInvoke(new Action(() => { if (Current(t)) web.Navigate(destination); }));
        };
        web.NavigationCompleted += async (s,e) => {
            if (!Current(t)) return;
            t.loaded=e.IsSuccess || e.HttpStatusCode==403 || e.HttpStatusCode==401 || e.HttpStatusCode==503;
            t.loadedAt=DateTime.UtcNow;
            // WebView can finish an attachment navigation before dispatching DownloadStarting.
            if (!t.loaded && t.fileRequest) {
                var navigation=e.NavigationId;
                await Task.Delay(3500);
                if (Current(t) && !t.loaded && !t.download && t.fileRequest &&
                    t.navigation==navigation) Finish(t,"failed");
            } else if (!t.loaded && !t.download &&
                e.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled &&
                e.WebErrorStatus!=CoreWebView2WebErrorStatus.ConnectionAborted)
                Finish(t,"failed");
        };
        web.ProcessFailed += (s,e) => { if (e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited) Finish(t,"failed"); };
        web.DownloadStarting += (s,e) => {
            e.Handled=true;
            var op=e.DownloadOperation;
            if (!Current(t) || t.download || !Selected(t,op.Uri) || op.TotalBytesToReceive>Limit) {
                e.Cancel=true;
                if (!t.download) Finish(t,op.TotalBytesToReceive>Limit?"oversize":"mismatch");
                return;
            }
            t.download=true;
            t.operation=op;
            t.lastProgress=DateTime.UtcNow;
            e.ResultFilePath=t.path;
            if (shown) { Opacity=0; Location=new Point(-32000,-32000); }
            op.BytesReceivedChanged += (a,b) => {
                t.lastProgress=DateTime.UtcNow;
                if (Current(t) && op.BytesReceived>Limit) { op.Cancel(); Finish(t,"oversize"); }
            };
            op.StateChanged += (a,b) => {
                if (op.State==CoreWebView2DownloadState.Completed) Finish(t,"saved");
                if (op.State==CoreWebView2DownloadState.Interrupted) Finish(t,"failed");
            };
        };
        web.SaveAsUIShowing += (s,e) => {
            if (!Current(t) || !t.offeredSave || !Selected(t,web.Source) || e.ContentMimeType!="application/pdf") {
                e.Cancel=true;
                return;
            }
            e.SuppressDefaultDialog=true;
            e.SaveAsFilePath=t.path;
            e.AllowReplace=false;
        };
        web.Navigate(t.url);
        while (Current(t)) {
            await Task.WhenAny(t.result.Task,Task.Delay(700));
            if (!Current(t)) break;
            double seconds=(DateTime.UtcNow-t.started).TotalSeconds;
            if (t.download) {
                if ((DateTime.UtcNow-t.lastProgress).TotalSeconds>1200) { Finish(t,"failed"); break; }
                Send(new {state="downloading",received=t.operation.BytesReceived});
                continue;
            }
            if (seconds>1200) { Finish(t,shown?"waiting":"failed"); break; }
            if (!shown && seconds>120) { Finish(t,"failed"); break; }
            if (!t.loaded || !Official(web.Source)) continue;
            double age=(DateTime.UtcNow-t.loadedAt).TotalSeconds;
            if (Selected(t,web.Source)) {
                // Save the PDF via the built-in viewer. Its HTML wrapper is not the score.
                if (!t.offeredSave && age>3) {
                    t.offeredSave=true;
                    var result=await web.ShowSaveAsUIAsync();
                    // Success means the request was accepted. DownloadStarting runs asynchronously.
                    if (result!=CoreWebView2SaveAsUIResult.Success && !t.download) Finish(t,"failed");
                }
                if (t.offeredSave && !t.download && age>30) Finish(t,"failed");
                continue;
            }
            if (age<1) continue;
            if (t.IsCatalog) {
                var navigation=t.navigation;
                string result=json.Deserialize<string>(await web.ExecuteScriptAsync(catalog));
                if (!Current(t) || navigation!=t.navigation) continue;
                if (result=="user") NeedUser(t);
                else if (result!=null && result.StartsWith("<h1 ") && result.Length<=4*1024*1024) {
                    t.fields=result;
                    Finish(t,"catalog");
                } else if (!shown && age>12) Finish(t,"failed");
                continue;
            }
            if (t.clicked) {
                // A new challenge can appear after an otherwise ordinary download link.
                if (age>15) NeedUser(t);
                continue;
            }
            string state=await web.ExecuteScriptAsync(inspect);
            if (state=="\"download\"") t.clicked=true;
            else if (state=="\"user\"" || (state=="\"unknown\"" && age>5) ||
                     (state=="\"loading\"" && age>25)) NeedUser(t);
        }
        return await t.result.Task;
    }
}
