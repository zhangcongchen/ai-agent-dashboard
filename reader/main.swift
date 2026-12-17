import Cocoa
import Vision
import ApplicationServices

// build/QuotaReader.app and data/ share the same project root.
let folder = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("data")
let file=folder.appendingPathComponent("view-quota.json")
func save(_ key:String,_ value:String,_ source:String,_ at:Date=Date()) throws {
 var d=[String:Any]()
 if FileManager.default.fileExists(atPath:file.path){
  guard let existing=try JSONSerialization.jsonObject(with:Data(contentsOf:file)) as? [String:Any] else{throw CocoaError(.fileReadCorruptFile)}
  d=existing
 }
 let t=Int64(at.timeIntervalSince1970*1000)
 if let a=d[key] as? [String:Any],let old=a["at"] as? Int64,old>=t{throw CocoaError(.fileWriteFileExists)}
 d[key]=["text":value,"at":t,"source":source]
 try JSONSerialization.data(withJSONObject:d).write(to:file,options:.atomic)
}
func match(_ s:String,_ regex:String)->[String]? {
 guard let r=try? NSRegularExpression(pattern:regex),let m=r.firstMatch(in:s,range:NSRange(s.startIndex...,in:s)) else{return nil}
 return (0..<m.numberOfRanges).map{Range(m.range(at:$0),in:s).map{String(s[$0])} ?? ""}
}
func filtered(_ lines:[String])->String? {
 let s=lines.joined(separator:" ").components(separatedBy:.whitespacesAndNewlines).joined().replacingOccurrences(of:"％",with:"%")
 guard let d=match(s,#"周限额重置时间[：:]?(\d{1,2}月\d{1,2}日)"#),let w=match(String(s.components(separatedBy:"额外的使用额度").first ?? ""),#"已使用(\d{1,3}(?:\.\d+)?)%"#),let n=Double(w[1]),n<=100 else{return nil}
 let ext=match(s,#"剩余([\d.,]+[亿万]?)个?词元"#)
 return "周限额重置时间："+d[1]+" 已使用 "+w[1]+"% "+(ext.map{"剩余 "+$0[1]+"个词元"} ?? "")
}
func attr(_ el:AXUIElement,_ key:String)->AnyObject?{
 var v:CFTypeRef?
 AXUIElementCopyAttributeValue(el,key as CFString,&v)
 return v
}
func permitted(_ id:String)->Bool{
 if #available(macOS 27.3, *){
  return AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionTargetBundleIdentifier as String:id] as CFDictionary)
 }
 return AXIsProcessTrusted()
}
func museQuota(_ lines:[String])->String?{
 guard let i=lines.firstIndex(where:{$0.hasPrefix("周限额重置时间")}),
 lines[..<i].contains(where:{["使用情况","通用","免费版"].contains($0)}),
 lines[i...].contains("额外的使用额度") else{return nil}
 return filtered(Array(lines[i...]))
}
func readMuse(_ status:inout String)->String?{
 let id="com.meta.endo"
 guard let app=NSRunningApplication.runningApplications(withBundleIdentifier:id).first else{status="未运行";return nil}
 guard permitted(id) else{status="未获 Muse 授权";return nil}
 let root=AXUIElementCreateApplication(app.processIdentifier)
 AXUIElementSetMessagingTimeout(root,0.3)
 guard let wins=attr(root,"AXWindows") as? [AXUIElement],!wins.isEmpty else{status="窗口不可读";return nil}
 let end=ProcessInfo.processInfo.systemUptime+4
 var budget=850
 for win in wins.prefix(3){
  var lines=[String]()
  func walk(_ e:AXUIElement,_ depth:Int){
   if depth>26 || budget<=0 || ProcessInfo.processInfo.systemUptime>end{return}
   budget-=1
   let role=attr(e,"AXRole") as? String ?? ""
   if ["AXTextField","AXTextArea","AXLink","AXMenu","AXImage","AXList","AXTable","AXToolbar"].contains(role){return}
   if ["AXStaticText","AXHeading","AXButton","AXGroup","AXWebArea"].contains(role){
    let desc=attr(e,"AXDescription") as? String ?? ""
    if ["聊天对话","聊天消息","旁聊","聊天记录"].contains(desc){return}
    for key in ["AXDescription","AXTitle","AXValue"]{
     if key=="AXValue" && role != "AXStaticText"{continue}
     let t=(key=="AXDescription" ? desc : attr(e,key) as? String ?? "").trimmingCharacters(in:.whitespacesAndNewlines)
     if t.count<95 && (["通用","使用情况","免费版","额外的使用额度"].contains(t) || t.hasPrefix("周限额重置时间") || t.hasPrefix("已使用") || t.hasPrefix("剩余")){
      if lines.last != t{lines.append(t)}
      break
     }
    }
   }
   if role=="AXStaticText" || role=="AXButton"{return}
   if let kids=attr(e,"AXChildren") as? [AXUIElement]{for child in kids.suffix(120){walk(child,depth+1)}}
  }
  walk(win,0)
  if let value=museQuota(lines){return value}
  if lines.contains("通用") || lines.contains("使用情况"){status="已找到设置，额度字段不完整"}
 }
 if budget<=0 || ProcessInfo.processInfo.systemUptime>end{status="读取窗口超时"}
 return nil
}
func gemText(_ lines:[String])->String?{
 let s=lines.joined(separator:" ")
 guard s.contains("Gemini Models"),let w=match(s,#"Weekly Limit Remaining[^%]{0,240}?([0-9]{1,3})%"#),let h=match(s,#"Five Hour Limit Remaining[^%]{0,240}?([0-9]{1,3})%"#),let a=Int(w[1]),let b=Int(h[1]),a<=100,b<=100 else{return nil}
 return "Weekly Limit Remaining "+w[1]+"% Five Hour Limit Remaining "+h[1]+"%"
}
func readGem()->String?{
 guard AXIsProcessTrusted(),let app=NSRunningApplication.runningApplications(withBundleIdentifier:"com.google.GeminiMacOS").first else{return nil}
 let root=AXUIElementCreateApplication(app.processIdentifier)
 AXUIElementSetMessagingTimeout(root,0.15)
 var nodes=0,lines=[String]()
 func scan(_ e:AXUIElement,_ depth:Int){
  if nodes>500 || depth>16{return}
  nodes+=1
  let role=attr(e,"AXRole") as? String ?? ""
  if ["Conversation turns","Sidebar","Conversation Log"].contains(attr(e,"AXDescription") as? String ?? "") {return}
  if role=="AXStaticText"{
   if let t=attr(e,"AXValue") as? String,t.count<190,["Models & Usage","Gemini Models","Weekly Limit Remaining","Five Hour Limit Remaining"].contains(t) || t.hasSuffix("%"){lines.append(t)}
   return
  }
  if !["AXApplication","AXWindow","AXSheet","AXGroup","AXWebArea","AXScrollArea","AXSplitGroup","AXHeading","AXDialog"].contains(role){return}
  if let c=attr(e,"AXChildren") as? [AXUIElement]{for k in c.prefix(60){scan(k,depth+1)}}
 }
 if let wins=attr(root,"AXWindows") as? [AXUIElement]{for w in wins.prefix(2){scan(w,0)}}
 guard lines.contains("Models & Usage"),let i=lines.firstIndex(of:"Gemini Models") else{return nil}
 return gemText(Array(lines[i...].prefix(7)))
}
func recognize(_ lines:[String])->(String,String)?{
 if let t=filtered(lines){return ("m",t)}
 let joined=lines.joined(separator:" ").replacingOccurrences(of:" %",with:"%")
 if let t=gemText([joined]){return ("g",t)}
 return nil
}
if CommandLine.arguments.contains("--test"){
 assert(recognize(["免费版","周限额重置时间：12月22日","已使用 5%","额外的使用额度","已使用 0%（剩余 309 亿个词元）"])?.1=="周限额重置时间：12月22日 已使用 5% 剩余 309亿个词元")
 assert(recognize(["Gemini Models","Weekly Limit Remaining","96%","Five Hour Limit Remaining","85%"])?.1=="Weekly Limit Remaining 96% Five Hour Limit Remaining 85%")
 assert(recognize(["Gemini Models","Weekly Limit Remaining","102%","Five Hour Limit Remaining","85%"])==nil)
 assert(recognize(["已使用 0%"])==nil)
 let demo=["通用","免费版","周限额重置时间：12月22日","已使用 13%","额外的使用额度","已使用 0%（剩余 309 亿个词元）"]
 assert(museQuota(demo).map{summary("m",$0)}=="Muse  周剩余 87% · 额外 309亿")
 assert(museQuota(demo.filter{!$0.contains("13%")})==nil)
 assert(museQuota(["已使用 0%"]+demo)==museQuota(demo))
 print("PASS");exit(0)
}
func summary(_ k:String,_ text:String)->String{
 if k=="m",let first=match(text,#"已使用 (\d+(?:\.\d+)?)%"#),let used=Double(first[1]){
  let extra=match(text,#"剩余 (.+)个词元"#)
  return "Muse  周剩余 "+String(format:"%g%%",100-used)+(extra.map{" · 额外 "+$0[1]} ?? "")
 }
 let nums=text.split(separator:" ").filter{$0.hasSuffix("%")}
 if nums.count==2{return "Gemini  5 小时 "+nums[1]+" · 周 "+nums[0]}
 return "未识别"
}
class Agent:NSObject,NSApplicationDelegate {
 var item:NSStatusItem!
 let menu=NSMenu()
 var info=[String:NSMenuItem](),previous=[String:String](),times=[String:Date]()
 var busy=false
 let queue=DispatchQueue(label:"local.quota.read",qos:.utility)
 func option(_ title:String,_ action:Selector?=nil)->NSMenuItem{
  let e=NSMenuItem(title:title,action:action,keyEquivalent:"")
  e.target=self;menu.addItem(e);return e
 }
 func applicationDidFinishLaunching(_ notification:Notification){
  item=NSStatusBar.system.statusItem(withLength:NSStatusItem.variableLength)
  item.button?.title="额度"
  item.menu=menu
  info["auth"]=option("等待检测")
  info["g"]=option("Gemini · Settings → Models")
  info["m"]=option("Muse · 设置 → 通用")
  menu.addItem(.separator())
  _=option("读取已打开的额度页",#selector(refresh))
  _=option("本机导入额度截图…",#selector(imageImport))
  _=option("打开系统与 App 保护覆盖设置…",#selector(settings))
  _=option("退出读取工具",#selector(stop))
  Timer.scheduledTimer(withTimeInterval:10,repeats:true){[weak self] _ in self?.poll()}
  poll()
  let a=NSAlert()
  a.messageText="AI 额度读取"
  a.informativeText="菜单栏「额度」可查看读取结果。\n\n自动读取需要系统与 App 保护覆盖权限，只在 Gemini 的 Settings → Models 或 Muse 的设置 → 通用已打开时读取。关掉页面后，快照将在 5 分钟后隐藏。\n\n也可直接导入局部截图，无需系统与 App 保护覆盖权限。"
  a.addButton(withTitle:"知道了")
  a.addButton(withTitle:"打开系统与 App 保护覆盖设置")
  a.addButton(withTitle:"导入截图")
  NSApp.activate(ignoringOtherApps:true)
  let choice=a.runModal()
  if choice == .alertSecondButtonReturn{settings()}
  if choice == .alertThirdButtonReturn{imageImport()}
 }
 @objc func stop(){NSApp.terminate(nil)}
 @objc func settings(){

  if let u=URL(string:"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"){NSWorkspace.shared.open(u)}
 }
 func record(_ key:String,_ text:String,_ source:String,_ time:Date=Date()){
  do{
   try save(key,text,source,time)
   times[key]=time;previous[key]=text
   info[key]?.title=summary(key,text)+" · "+DateFormatter.localizedString(from:time,dateStyle:.none,timeStyle:.short)
  }catch{info[key]?.title="写入失败，请允许访问文稿文件夹"}
 }
 @objc func refresh(){times.removeAll();poll()}
 func poll(){
  let trusted=AXIsProcessTrusted()
  info["auth"]?.title=trusted ? "只读检查 1.1 · 每 10 秒":"未授权 · 可使用截图导入"
  guard trusted,!busy else{return}
  busy=true
  queue.async{
   var reason="未识别到通用页"
   let g=readGem(),m=readMuse(&reason)
   let failure=reason
   let allowed=permitted("com.google.GeminiMacOS")
   DispatchQueue.main.async{
    self.busy=false
    for (key,t) in [("g",g),("m",m)] {
     if let value=t{
      if self.previous[key] != value || Date().timeIntervalSince(self.times[key] ?? .distantPast)>=60{self.record(key,value,"view")}
     }else{
      self.info[key]?.title=key=="g" ? (allowed ? "Gemini · 等待打开 Models":"Gemini · 未获授权"):"Muse · "+failure
     }
    }
   }
  }
 }
 @objc func imageImport(){
  let panel=NSOpenPanel();panel.message="选择刚截取的用量区域，保留 Gemini Models 或周限额重置时间"
  guard panel.runModal() == .OK,let url=panel.url else{return}
  let alert=NSAlert()
  do{
   let date=try url.resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate ?? .distantPast
   guard Date().timeIntervalSince(date)<300,date<=Date() else{alert.messageText="请使用最近 5 分钟的截图";alert.runModal();return}
   let req=VNRecognizeTextRequest()
   req.recognitionLanguages=["zh-Hans","en-US"];req.recognitionLevel = .accurate
   try VNImageRequestHandler(url:url,options:[:]).perform([req])
   let lines=(req.results ?? []).compactMap{$0.topCandidates(1).first?.string}
   guard let (k,t)=recognize(lines) else{alert.messageText="未识别完整额度，请重新截取用量区域";alert.runModal();return}
   alert.messageText=summary(k,t)
   alert.addButton(withTitle:"确认导入");alert.addButton(withTitle:"取消")
   if alert.runModal() == .alertFirstButtonReturn{record(k,t,"screen",date)}
  }catch{alert.messageText="读取图片失败";alert.runModal()}
 }
}
let app=NSApplication.shared
let delegate=Agent()
app.delegate=delegate
app.setActivationPolicy(.accessory)
app.run()
