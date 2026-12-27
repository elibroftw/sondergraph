package com.lenerva.sondergraph;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.os.Bundle;
import android.util.AtomicFile;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.JSONObject;

/** Remote sites never receive a native interface. Only bundled offline assets can write the selected document. */
public final class MainActivity extends Activity {
    private static final String LOCAL = "https://local.sondergraph.invalid";
    private static final int FILE = 1, OPEN = 2, CREATE = 3, EXPORT = 4, RECOVER = 5;
    private FrameLayout content;
    private WebView browser;
    private SharedPreferences prefs;
    private ValueCallback<Uri[]> files;
    private String address;
    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private void notice(String message) { Toast.makeText(this,message,Toast.LENGTH_LONG).show(); }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("launcher",MODE_PRIVATE);
        content = new FrameLayout(this);
        content.setOnApplyWindowInsetsListener((view,insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(content);
        if (android.os.Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::goBack);
        launcher();
    }
    @Override public void onBackPressed() { goBack(); }
    private void goBack() {
        if (browser == null) finish();
        else if (browser.canGoBack()) browser.goBack();
        else launcher();
    }
    private void closeBrowser() {
        if (files != null) { files.onReceiveValue(null); files=null; }
        content.removeAllViews();
        if (browser != null) { browser.stopLoading(); browser.destroy(); browser=null; }
    }
    @Override protected void onDestroy() { closeBrowser(); super.onDestroy(); }
    private TextView label(LinearLayout row,String value,int size) {
        TextView text = new TextView(this);
        text.setTextColor(Color.rgb(218,234,252)); text.setText(value); text.setTextSize(size);
        text.setPadding(0,dp(16),0,dp(8)); row.addView(text); return text;
    }
    private Button button(LinearLayout row,String text,Runnable run) {
        Button b = new Button(this);
        b.setText(text); b.setAllCaps(false); b.setOnClickListener(v -> run.run());
        row.addView(b,new LinearLayout.LayoutParams(-1,-2)); return b;
    }
    private void launcher() {
        closeBrowser();
        content.setBackgroundColor(Color.rgb(5,7,13));
        ScrollView scroll = new ScrollView(this);
        LinearLayout row = new LinearLayout(this); row.setOrientation(LinearLayout.VERTICAL);
        row.setPadding(dp(20),dp(26),dp(20),dp(32)); scroll.addView(row); content.addView(scroll);
        label(row,"sondergraph",32).setTypeface(Typeface.DEFAULT_BOLD);
        label(row,"Open a workspace or family",18);
        EditText url = new EditText(this); url.setSingleLine(true);
        url.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        url.setText(prefs.getString("last","sondergraph.lenerva.com")); url.setSelectAllOnFocus(true); row.addView(url);
        button(row,"Connect and remember",() -> connect(url.getText().toString())).setTextColor(Color.CYAN);
        Set<String> sites = new TreeSet<>(prefs.getStringSet("sites",Collections.emptySet()));
        sites.add("https://vasaikers.com");
        for (String site : sites) {
            Button b = button(row,site.replaceFirst("^https://",""),() -> connect(site));
            b.setOnLongClickListener(view -> {
                Set<String> keep = new HashSet<>(prefs.getStringSet("sites",Collections.emptySet()));
                keep.remove(site); prefs.edit().putStringSet("sites",keep).remove("last").apply(); launcher(); return true;
            });
        }
        label(row,"On this device",18);
        button(row,"Open local workspace",() -> open(LOCAL+"/",new Storage(null)));
        if (new File(getFilesDir(),"workspace.json").exists())
            button(row,"Export local copy…",() -> choose(EXPORT));
        button(row,"New external workspace…",() -> choose(CREATE));
        button(row,"Open workspace file…",() -> choose(OPEN));
        String recent = prefs.getString("external",null);
        if (recent != null) button(row,"Reopen external workspace",() -> open(LOCAL+"/",new Storage(Uri.parse(recent))));
        if (new File(getFilesDir(),"recovery.json").exists())
            button(row,"Export previous external copy…",() -> choose(RECOVER));
        label(row,"Choose a file in Files, on an SD card or in a storage provider. External files contain private data. Long press a saved address to forget it.",13);
    }
    private void connect(String input) {
        String text = input.trim();
        if (!text.contains("://")) text = "https://" + text;
        try {
            java.net.URI uri = java.net.URI.create(text);
            if (!"https".equals(uri.getScheme()) || uri.getHost()==null || uri.getUserInfo()!=null ||
                uri.getQuery()!=null || uri.getFragment()!=null || !uri.getRawPath().matches("(/|/hub|/community/?|/(workspace|community)/[a-z0-9-]{3,48}/?)?"))
                throw new IllegalArgumentException();
            Set<String> sites = new HashSet<>(prefs.getStringSet("sites",Collections.emptySet()));
            sites.add(text);
            prefs.edit().putStringSet("sites",sites).putString("last",text).apply();
            open(text,null);
        } catch (IllegalArgumentException error) { notice("Enter an HTTPS server or family link."); }
    }
    private void choose(int action) {
        Intent pick = new Intent(action == OPEN ? Intent.ACTION_OPEN_DOCUMENT : Intent.ACTION_CREATE_DOCUMENT);
        pick.setType("application/json"); pick.addCategory(Intent.CATEGORY_OPENABLE);
        pick.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        if (action!=OPEN) pick.putExtra(Intent.EXTRA_TITLE,action==CREATE ? "Sondergraph.json" : "Sondergraph-copy.json");
        startActivityForResult(pick, action);
    }
    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if (request == FILE && files != null) {
            files.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data)); files=null;
        } else if ((request==EXPORT || request==RECOVER) && result==RESULT_OK && data!=null && data.getData()!=null) {
            AtomicFile source=new AtomicFile(new File(getFilesDir(),request==EXPORT ? "workspace.json" : "recovery.json"));
            try (InputStream in=source.openRead(); OutputStream out=getContentResolver().openOutputStream(data.getData(),"wt")) {
                if (out==null) throw new IOException();
                byte[] buffer=new byte[8192]; int n;
                while ((n=in.read(buffer))!=-1) out.write(buffer,0,n);
            } catch (Exception ex) { notice("Could not export a copy."); return; }
            notice("Copy exported.");
        } else if ((request==OPEN || request==CREATE) && result==RESULT_OK && data!=null && data.getData()!=null) {
            Uri uri = data.getData();
            try {
                if (!"content".equals(uri.getScheme())) throw new SecurityException();
                getContentResolver().takePersistableUriPermission(uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                prefs.edit().putString("external",uri.toString()).apply();
                open(LOCAL+"/",new Storage(uri));
            } catch (SecurityException ex) { notice("Choose a writable document that supports persistent access."); }
        }
    }
    private static WebResourceResponse asset(InputStream body,String mime) {
        return new WebResourceResponse(mime,"utf-8",body);
    }
    private void open(String url,Storage local) {
        closeBrowser();
        address = url;
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL); content.addView(column);
        LinearLayout top = new LinearLayout(this);
        Button back = new Button(this); back.setText("‹ Sites"); back.setAllCaps(false);
        back.setOnClickListener(v -> launcher()); top.addView(back);
        TextView title = label(top,local==null ? Uri.parse(url).getHost() : local.uri==null ? "Local workspace" : "External workspace",14);
        title.setSingleLine(true); column.addView(top);
        browser = new WebView(this); column.addView(browser,new LinearLayout.LayoutParams(-1,0,1));
        WebSettings settings = browser.getSettings(); settings.setJavaScriptEnabled(true); settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false); settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (local!=null) browser.addJavascriptInterface(local,"SondergraphStorage");
        browser.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req) {
                Uri target=req.getUrl();
                if (local==null && "https".equals(target.getScheme()) && Uri.parse(url).getAuthority().equals(target.getAuthority())) {
                    if (target.getPath()!=null && target.getPath().matches("/(workspace|community)/[a-z0-9-]+/?")) {
                        Set<String> saved=new HashSet<>(prefs.getStringSet("sites",Collections.emptySet()));
                        saved.add(target.buildUpon().clearQuery().fragment(null).build().toString());
                        prefs.edit().putStringSet("sites",saved).apply();
                    }
                    return false;
                }
                if (req.isForMainFrame() && req.hasGesture() && target.getHost()!=null && target.getUserInfo()==null
                    && ("https".equals(target.getScheme()) || "http".equals(target.getScheme()))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW,target)); }
                    catch (ActivityNotFoundException ex) { notice("No browser is available."); }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest req) {
                if (local==null) return null;
                Uri uri = req.getUrl();
                String path=uri.getPath();
                if (!uri.toString().startsWith(LOCAL+"/") || path==null || path.contains(".."))
                    return asset(null,"text/plain");
                if (path.equals("/")) path="/index.html";
                String type = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" :
                    path.endsWith(".woff2") ? "font/woff2" : path.endsWith(".svg") ? "image/svg+xml" : "text/html";
                try { return asset(getAssets().open(path.substring(1)),type); }
                catch (IOException ex) { return asset(null,"text/plain"); }
            }
        });
        browser.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> callback,FileChooserParams params) {
                if (files!=null) files.onReceiveValue(null);
                files=callback;
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
                startActivityForResult(pick,FILE); return true;
            }
        });
        browser.loadUrl(address);
    }

    public final class Storage {
        private final Uri uri;
        private final AtomicFile file = new AtomicFile(new File(getFilesDir(),"workspace.json"));
        private boolean writable;
        private String previous;
        Storage(Uri selected) { uri=selected; }
        @JavascriptInterface public void openSite(String site) { runOnUiThread(() -> connect(site)); }
        @JavascriptInterface public synchronized String read() {
            try {
                if (uri==null && !file.getBaseFile().exists()) { writable=true; previous=""; return ""; }
                try (InputStream in = uri==null ? file.openRead() : getContentResolver().openInputStream(uri)) {
                    ByteArrayOutputStream data=new ByteArrayOutputStream();
                    byte[] buf=new byte[8192]; int n;
                    while ((n=in.read(buf))!=-1) {
                        if (data.size()+n>16777216) throw new IOException();
                        data.write(buf,0,n);
                    }
                    String json=data.toString("UTF-8");
                    if (!json.isEmpty() && new JSONObject(json).getInt("version")!=1) throw new IOException();
                    writable=true; previous=json; return json;
                }
            } catch (Exception e) { return null; }
        }
        private void replace(AtomicFile target,byte[] bytes) throws IOException {
            FileOutputStream output=target.startWrite();
            try { output.write(bytes); target.finishWrite(output); }
            catch (IOException e) { target.failWrite(output); throw e; }
        }
        @JavascriptInterface public synchronized boolean save(String data) {
            byte[] bytes=data.getBytes(StandardCharsets.UTF_8);
            if (!writable || bytes.length>16777216) return false;
            try {
                if (uri==null) {
                    replace(file,bytes);
                } else {
                    String expected=previous;
                    if (!expected.equals(read())) {
                        writable=false;
                        runOnUiThread(() -> notice("File changed or unavailable. Reopen it before editing."));
                        return false;
                    }
                    if (!expected.isEmpty()) replace(new AtomicFile(new File(getFilesDir(),"recovery.json")),
                        expected.getBytes(StandardCharsets.UTF_8));
                    try (OutputStream out=getContentResolver().openOutputStream(uri,"wt")) { out.write(bytes); }
                }
                previous=data;
                return true;
            } catch (Exception ex) { return false; }
        }
    }
}
