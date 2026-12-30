import type { BookRecord, LibraryEntry, LoadedBookContent, UpdateBookMetaInput } from './types';

export const BUNDLED_PREFIX = 'bundled://';

export function isBundledPath(localPath?: string): localPath is `bundled://${string}` {
  return typeof localPath === 'string' && localPath.startsWith(BUNDLED_PREFIX);
}

interface Sample {
  slug: string;
  title: string;
  authors: string[];
  language: string;
  subjects: string[];
  coverAccent: string;
  description: string;
  format: 'epub' | 'md';
  chapters: [title: string, ...paragraphs: string[]][];
}

// 每一行正文为一个自然段。只把书目写入书架，正文始终留在应用内。
const samples: Sample[] = [
  {
    slug: 'hongloumeng',
    title: '红楼梦（节选）',
    authors: ['曹雪芹'],
    language: 'zh',
    subjects: ['文学经典', '古典小说'],
    coverAccent: '#7A3C2C',
    description: '清代长篇人情小说巅峰之作，收录开卷三回经典选段，含甄士隐梦幻识通灵、冷子兴演说荣国府与林黛玉初进贾府。',
    format: 'epub',
    chapters: [
      [
        '第一回 甄士隐梦幻识通灵',
        '此开卷第一回也。作者自云：因曾历过一番梦幻之后，故将真事隐去，而借“通灵”之说，撰此《石头记》一书也，故曰“甄士隐”云云。但书中所记何事何人？自又云：“今风尘碌碌，一事无成，忽念及当日所有之女子，一一细考较去，觉其行止见识，皆出我之上。何我堂堂须眉，诚不若彼裙钗哉？实愧则有余，悔又无益之大无可如何之日也！”',
        '“当此，则自欲将已往所赖天恩祖德，锦衣纨绔之时，饫甘餍肥之日，背父兄教育之恩，负师友规谈之德，以至今日一技无成、半生潦倒之罪，编述一集，以告天下人。我之罪固不免，然闺阁中本自历历有人，万不可因我之不肖，自护己短，一并使其泯灭也。虽今日之茅椽蓬牖，瓦灶绳床，其晨夕风露，阶柳庭花，亦未有妨我之襟怀笔墨者。虽我未学，下笔无文，又何妨用假语村言，敷演出一段故事来，亦可使闺阁昭传，复可悦世之目，破人愁闷，不亦宜乎？”故曰“贾雨村”云云。',
        '列位看官：你道此书从何而来？说起根由虽近荒唐，细按则深有趣味。待在下将此来历注明，方使阅者了然不惑。',
        '原来女娲氏炼石补天之时，于大荒山无稽崖炼成高经十二丈、方经二十四丈顽石三万六千五百零一块。那娲皇只用了三万六千五百块，只单单的剩了一块未用，便弃在此山青埂峰下。谁知此石自经煅炼之后，灵性已通，因见众石俱得补天，独自己无材不堪入选，遂自怨自叹，日夜悲号惭愧。',
        '一日，正当嗟悼之际，俄见一僧一道远远而来，生得骨格不凡，丰神迥异，说说笑笑，来至峰下，坐于石边高谈快论。先是说些云山雾海神仙玄幻之事，后便说到红尘中荣华富贵。此石听了，不觉打动凡心，也想要到人间去享一享这荣华富贵，但自恨粗蠢，不得已，便口吐人言，向那僧道说道：“大师，弟子蠢物，不能见礼了。适闻二位谈那人世间荣耀繁华，心切慕之。弟子质虽粗蠢，性却稍通，况见二师仙形道体，定非凡品，必有补天济世之材，利物济人之德。如蒙发一点慈心，携带弟子得入红尘，在那富贵场中，温柔乡里受享几年，自当永佩洪恩，万劫不忘也。”',
        '二仙师听毕，齐憨笑道：“善哉，善哉！那红尘中有却有些乐事，但不能永远依恃；况又有‘美中不足，好事多魔’八个字紧相连属，瞬息间则又乐极悲生，人非物换，究竟是到头一梦，万境归空，倒不如不去的好。”这石凡心已炽，那里听得进这话去，乃复苦求再四。',
        '……',
        '当日地陷东南，这东南一隅有处曰姑苏，有城曰阊门者，最是红尘中一二等富贵风流之地。这阊门外有个十里街，街内有个仁清巷，巷内有个古庙，因地方窄狭，人皆呼作葫芦庙。庙旁住着一家乡宦，姓甄，名费，字士隐。嫡妻封氏，情性贤淑，深明礼义。家中虽不甚富贵，然本地便也推他为望族了。因这甄士隐禀性恬淡，不以功名为念，每日只以观花修竹、酌酒吟诗为乐，倒是神仙一流人品。只是一件不足，如今年已半百，膝下无儿，只有一女，乳名英莲，年方三岁。',
        '一日，炎夏永昼，士隐于书房闲坐，至手倦抛书，伏几少憩，不觉朦胧睡去。梦至一处，不辨是何地方。忽见那厢来了一僧一道，且行且谈。只听道人问道：“你携了这蠢物，意欲何往？”那僧笑道：“你放心，如今现有一段风流公案正该了结，这一干风流冤家尚未投胎入世。趁此机会，就将此蠢物夹带于中，使他去经历经历。”',
        '那道人道：“原来近日风流冤孽又将造劫历世去不成？但不知落于何方何处？”那僧笑道：“此事说来好笑，竟是千古未闻的罕事。只因西方灵河岸上三生石畔，有绛珠草一株，时有赤瑕宫神瑛侍者，日以甘露灌溉，这绛珠草便得久延岁月。后来既受天地精华，复得雨露滋养，遂得脱却草胎木质，得换人形，仅修成个女体，终日游于离恨天外，饥则食蜜青果为膳，渴则饮灌愁海水为汤。”',
      ],
      [
        '第二回 冷子兴演说荣国府',
        '却说封肃因听见公差传唤，忙出来陪笑启问。那些人只嚷：“快请出甄爷来！”封肃忙陪笑道：“小人姓封，并不姓甄。只有当日小婿姓甄，今已出家一二年了，不知可是问他？”那些公人道：“我们也不知什么‘真’‘假’，既是你的女婿，就带了你去亲见太爷面禀，省得乱跑。”说着，不容封肃多言，大家推拥他去了。',
        '封家各各惊慌，不知何兆。那天约二更时，只见封肃方回来，欢天喜地。众人忙问端的。他乃说道：“原来新升的太爷姓贾名化，本是湖州人氏，曾与女婿旧日相交。方才在咱门前过去，因见娇杏那丫头买线，所以他只当女婿移住于此。我将缘故回明，那太爷倒伤感叹息了一回，又问外孙女儿，我说看灯丢了。太爷说：‘不妨，我自使番役务必探访回来。’说了一回话，临走又送我二两银子。”',
        '……',
        '这日，偶至郭外，意欲赏鉴那村野风光。忽信步至一山环水旋、茂林深竹之处，隐隐的有座庙宇，门巷倾颓，墙垣朽败，门前有额，题着“智通寺”三字，门旁又有一副旧破的对联，曰：',
        '身后有余忘缩手，眼前无路想回头。',
        '雨村看了，因想到：“这两句话，文虽浅近，其意则深。我也曾游过些名山大刹，倒不曾见过这话头，其中想必有个翻过筋斗来的亦未可知，何不进去一访。”想着，走入看时，只有一个龙钟老僧在那里煮粥。雨村见了，便不在意。及至问他两句话，那老僧既聋且昏，齿落舌钝，所答非所问。',
        '雨村不耐烦，便仍出来，意欲到那村肆中沽饮三杯，以助野趣。于是款步行来，将入肆门，只见座上吃酒之客有一人起身大笑，接了出来，口内说：“奇遇，奇遇。”雨村忙看时，此人是都中古董行中贸易的，姓冷，号子兴者，旧日在都相识。雨村最赞这冷子兴是个有作为大本领的人，这子兴又借雨村斯文之名，故二人说话投机，最相契合。',
        '……',
        '子兴叹道：“老先生休如此说。如今的这宁荣两门，也都萧疏了，不比先时的光景。”雨村道：“当日宁荣两宅的人口也极多，如何就萧疏了？”冷子兴道：“正是，说来话长。”',
        '雨村道：“去岁我到金陵地界，因欲游览六朝遗迹，那日进了石头城，从他老宅门前经过。街东是宁国府，街西是荣国府，二宅相连，竟将大半条街占了。大门前虽冷落无人，隔着围墙一望，里面厅殿楼阁，也还都峥嵘轩峻；就是后一带花园子里面树木山石，也还都有蓊蔚洇润之气，那里像个衰败之家？”',
        '冷子兴笑道：“亏你是进士出身，原来不通！古人有云：‘百足之虫，死而不僵。’如今虽说不及先年那样兴盛，较之平常仕宦之家，到底气象不同。如今生齿日繁，事务日盛，主仆上下，安富尊荣者尽多，运筹谋画者无一；其日用排场费用，又不能将就省俭。如今外面的架子虽未甚倒，内囊却也尽上来了。这还是小事。更有一件大事，谁知这样钟鸣鼎食之家，翰墨诗书之族，如今的儿孙，竟一代不如一代了！”',
      ],
      [
        '第三回 林黛玉抛父进京都',
        '却说雨村忙回头看时，不是别人，乃是当日同僚一案参革的号张如圭者。他系本地人，革后家居，今打听得都中奏准起复旧员之信，他便四下里寻情找门路，忽遇见雨村，故忙道喜。二人见了礼，张如圭便将此信告诉雨村，雨村自是欢喜，忙忙的叙了两句，遂作别各自回家。',
        '冷子兴听得此言，便忙献计，令雨村央烦林如海，转向都中去央烦贾政。雨村领其意，作别回至馆中，忙寻邸报看真确了。',
        '……',
        '且说黛玉自那日弃舟登岸时，便有荣国府打发了轿子并拉行李的车辆久候了。这林黛玉常听得母亲说过，他外祖母家与别家不同。他近日所见的这几个三等仆妇，吃穿用度，已是不凡了，何况今至其家。因此步步留心，时时在意，不肯轻易多说一句话，多行一步路，惟恐被人耻笑了他去。',
        '自上了轿，进入城中，从纱窗向外瞧了一瞧，其街市之繁华，人烟之阜盛，自与别处不同。又行了半日，忽见街北蹲着两个大石狮子，三间兽头大门，门前列坐着十来个华冠丽服之人。正门却不开，只有东西两角门有人出入。正门之上有一匾，匾上大书“敕造宁国府”五个大字。黛玉想道：“这必是外祖之长房了。”想着，又往西行，不多远，照样也是三间大门，方是荣国府了。却不进正门，只进了西边角门。那轿夫抬进去，走了一射之地，将转弯时，便歇下退出去了。',
        '后面的婆子们已都下了轿，赶上前来。另换了三四个衣帽周全十七八岁的小厮上来，复抬起轿子。众婆子步下围随至一垂花门前落下。众小厮退出，众婆子上来打起轿帘，扶黛玉下轿。林黛玉扶着婆子的手，进了垂花门，两边是抄手游廊，当中是穿堂，当地放着一个紫檀架子大理石的大插屏。转过插屏，小小的三间厅，厅后就是后面的正房大院。',
        '正面五间上房，皆雕梁画栋，两边穿山游廊厢房，挂着各色鹦鹉、画眉等鸟雀。台矶之上，坐着几个穿红着绿的丫头，一见他们来了，便忙都笑迎上来，说：“刚才老太太还念呢，可巧就来了。”于是三四人争着打起帘笼，一面听得人回话：“林姑娘到了。”',
        '黛玉方进入房时，只见两个人搀着一位鬓发如银的老母迎上来，黛玉便知是他外祖母。方欲拜见时，早被他外祖母一把搂入怀中，心肝儿肉叫着大哭起来。当下地下侍立之人，无不掩面涕泣，黛玉也哭个不住。一时众人慢慢解劝住了，黛玉方拜见了外祖母。此即冷子兴所云之史氏太君，贾赦贾政之母也。',
        '……',
        '一语未了，只听后院中有人笑声，说：“我来迟了，不曾迎接远客！”黛玉纳罕道：“这些人个个皆敛声屏气，恭肃严整如此，这来者系谁，这样放诞无礼？”心下想时，只见一群媳妇丫鬟围拥着一个人从后房门进来。',
        '这个人打扮与众姑娘不同，彩绣辉煌，恍若神妃仙子。头上戴着金丝八宝攒珠髻，绾着朝阳五凤挂珠钗；项上戴着赤金盘螭璎珞圈；裙边系着豆绿宫绦，双衡比目玫瑰佩；身上穿着缕金百蝶穿花大红洋缎窄裉袄，外罩五彩刻丝石青银鼠褂，下着翡翠撒花洋绉裙。一双丹凤三角眼，两弯柳叶吊梢眉，身量苗条，体格风骚，粉面含春威不露，丹唇未启笑先闻。',
      ],
    ],
  },
  {
    slug: 'songci',
    title: '宋词名篇选',
    authors: ['苏轼', '辛弃疾', '李清照'],
    language: 'zh',
    subjects: ['诗词典籍', '文学经典'],
    coverAccent: '#334E52',
    description: '精选两宋豪放与婉约代表词作，适合竖排古籍模式品读，收录《念奴娇》《水调歌头》《青玉案》《声声慢》等名篇。',
    format: 'md',
    chapters: [
      [
        '第一卷 · 豪放词选 · 苏轼',
        '念奴娇 · 赤壁怀古',
        '大江东去，浪淘尽，千古风流人物。故垒西边，人道是，三国周郎赤壁。乱石穿空，惊涛拍岸，卷起千堆雪。江山如画，一时多少豪杰。',
        '遥想公瑾当年，小乔初嫁了，雄姿英发。羽扇纶巾，谈笑间，樯橹灰飞烟灭。故国神游，多情应笑我，早生华发。人生如梦，一尊还酹江月。',
        '水调歌头',
        '丙辰中秋，欢饮达旦，大醉，作此篇，兼怀子由。',
        '明月几时有？把酒问青天。不知天上宫阙，今夕是何年。我欲乘风归去，又恐琼楼玉宇，高处不胜寒。起舞弄清影，何似在人间。',
        '转朱阁，低绮户，照无眠。不应有恨，何事长向别时圆？人有悲欢离合，月有阴晴圆缺，此事古难全。但愿人长久，千里共婵娟。',
        '定风波',
        '三月七日，沙湖道中遇雨。雨具先去，同行皆狼狈，余独不觉。已而遂晴，故作此。',
        '莫听穿林打叶声，何妨吟啸且徐行。竹杖芒鞋轻胜马，谁怕？一蓑烟雨任平生。',
        '料峭春风吹酒醒，微冷，山头斜照却相迎。回首向来萧瑟处，归去，也无风雨也无晴。',
        '江城子 · 密州出猎',
        '老夫聊发少年狂。左牵黄，右擎苍。锦帽貂裘，千骑卷平冈。为报倾城随太守，亲射虎，看孙郎。',
        '酒酣胸胆尚开张。鬓微霜，又何妨！持节云中，何日遣冯唐？会挽雕弓如满月，西北望，射天狼。',
      ],
      [
        '第一卷 · 豪放词选 · 辛弃疾',
        '青玉案 · 元夕',
        '东风夜放花千树。更吹落、星如雨。宝马雕车香满路。凤箫声动，玉壶光转，一夜鱼龙舞。',
        '蛾儿雪柳黄金缕。笑语盈盈暗香去。众里寻他千百度。蓦然回首，那人却在，灯火阑珊处。',
        '破阵子 · 为陈同甫赋壮词以寄之',
        '醉里挑灯看剑，梦回吹角连营。八百里分麾下炙，五十弦翻塞外声，沙场秋点兵。',
        '马作的卢飞快，弓如霹雳弦惊。了却君王天下事，赢得生前身后名。可怜白发生！',
        '永遇乐 · 京口北固亭怀古',
        '千古江山，英雄无觅，孙仲谋处。舞榭歌台，风流总被，雨打风吹去。斜阳草树，寻常巷陌，人道寄奴曾住。想当年，金戈铁马，气吞万里如虎。',
        '元嘉草草，封狼居胥，赢得仓皇北顾。四十三年，望中犹记，烽火扬州路。可堪回首，佛狸祠下，一片神鸦社鼓！凭谁问，廉颇老矣，尚能饭否？',
        '西江月 · 夜行黄沙道中',
        '明月别枝惊鹊，清风半夜鸣蝉。稻花香里说丰年，听取蛙声一片。',
        '七八个星天外，两三点雨山前。旧时茅店社林边，路转溪桥忽见。',
        '南乡子 · 登京口北固亭有怀',
        '何处望神州？满眼风光北固楼。千古兴亡多少事？悠悠。不尽长江滚滚流。',
        '年少万兜鍪，坐断东南战未休。天下英雄谁敌手？曹刘。生子当如孙仲谋。',
      ],
      [
        '第二卷 · 婉约词选 · 李清照',
        '声声慢',
        '寻寻觅觅，冷冷清清，凄凄惨惨戚戚。乍暖还寒时候，最难将息。三杯两盏淡酒，怎敌他、晚来风急！雁过也，正伤心，却是旧时相识。',
        '满地黄花堆积。憔悴损，如今有谁堪摘？守着窗儿，独自怎生得黑！梧桐更兼细雨，到黄昏、点点滴滴。这次第，怎一个愁字了得！',
        '一剪梅',
        '红藕香残玉簟秋。轻解罗裳，独上兰舟。云中谁寄锦书来？雁字回时，月满西楼。',
        '花自飘零水自流。一种相思，两处闲愁。此情无计可消除，才下眉头，却上心头。',
        '醉花阴',
        '薄雾浓云愁永昼，瑞脑销金兽。佳节又重阳，玉枕纱厨，半夜凉初透。',
        '东篱把酒黄昏后，有暗香盈袖。莫道不销魂，帘卷西风，人比黄花瘦。',
        '如梦令',
        '常记溪亭日暮，沉醉不知归路。兴尽晚回舟，误入藕花深处。争渡，争渡，惊起一滩鸥鹭。',
        '如梦令',
        '昨夜雨疏风骤，浓睡不消残酒。试问卷帘人，却道海棠依旧。知否，知否？应是绿肥红瘦。',
        '武陵春',
        '风住尘香花已尽，日晚倦梳头。物是人非事事休，欲语泪先流。',
        '闻说双溪春尚好，也拟泛轻舟。只恐双溪舴艋舟，载不动许多愁。',
      ],
      [
        '第二卷 · 婉约词选 · 柳永与晏殊',
        '柳永 · 雨霖铃',
        '寒蝉凄切，对长亭晚，骤雨初歇。都门帐饮无绪，留恋处，兰舟催发。执手相看泪眼，竟无语凝噎。念去去，千里烟波，暮霭沉沉楚天阔。',
        '多情自古伤离别，更那堪、冷落清秋节！今宵酒醒何处？杨柳岸，晓风残月。此去经年，应是良辰好景虚设。便纵有千种风情，更与何人说？',
        '柳永 · 蝶恋花',
        '伫倚危楼风细细。望极春愁，黯黯生天际。草色烟光残照里，无言谁会凭阑意。',
        '拟把疏狂图一醉。对酒当歌，强乐还无味。衣带渐宽终不悔，为伊消得人憔悴。',
        '柳永 · 八声甘州',
        '对潇潇暮雨洒江天，一番洗清秋。渐霜风凄紧，关河冷落，残照当楼。是处红衰翠减，苒苒物华休。惟有长江水，无语东流。',
        '不忍登高临远，望故乡渺邈，归思难收。叹年来踪迹，何事苦淹留？想佳人、妆楼颙望，误几回、天际识归舟。争知我、倚阑干处，正恁凝愁！',
        '晏殊 · 浣溪沙',
        '一曲新词酒一杯，去年天气旧亭台。夕阳西下几时回？',
        '无可奈何花落去，似曾相识燕归来。小园香径独徘徊。',
        '晏殊 · 蝶恋花',
        '槛菊愁烟兰泣露。罗幕轻寒，燕子双飞去。明月不谙离恨苦，斜光到晓穿朱户。',
        '昨夜西风凋碧树。独上高楼，望尽天涯路。欲寄彩笺兼尺素，山长水阔知何处？',
      ],
    ],
  },
  {
    slug: 'walden',
    title: 'Walden (Selected Chapters)',
    authors: ['Henry David Thoreau'],
    language: 'en',
    subjects: ['世界名著', '哲学随笔'],
    coverAccent: '#2E4A3E',
    description: 'Thoreau’s timeless meditation on simple living in natural surroundings at Walden Pond, selected for crisp serif typography.',
    format: 'epub',
    chapters: [
      [
        'Chapter I · Economy',
        'When I wrote the following pages, or rather the bulk of them, I lived alone, in the woods, a mile from any neighbor, in a house which I had built myself, on the shore of Walden Pond, in Concord, Massachusetts, and earned my living by the labor of my hands only. I lived there two years and two months. At present I am a sojourner in civilized life again.',
        'I should not obtrude my affairs so much on the notice of my readers if very particular inquiries had not been made by my townsmen concerning my mode of life, which some would call impertinent, though they do not appear to me at all impertinent, but, considering the circumstances, very natural and pertinent. Some have asked what I got to eat; if I did not feel lonesome; if I was not afraid; and the like. Others have been curious to learn what portion of my income I devoted to charitable purposes; and some, who have large families, how many poor children I maintained. I will therefore ask those of my readers who feel no particular interest in me to pardon me if I undertake to answer some of these questions in this book.',
        'In most books, the I, or first person, is omitted; in this it will be retained; that, in respect to egotism, is the main difference. We commonly do not remember that it is, after all, always the first person that is speaking. I should not talk so much about myself if there were anybody else whom I knew as well. Unfortunately, I am confined to this theme by the narrowness of my experience. Moreover, I, on my side, require of every writer, first or last, a simple and sincere account of his own life, and not merely what he has heard of other men’s lives; some such account as he would send to his kindred from a distant land; for if he has lived sincerely, it must have been in a distant land to me.',
        'Perhaps these pages are more particularly addressed to poor students. As for the rest of my readers, they will accept such portions as apply to them. I trust that none will stretch the seams in putting on the coat, for it may do good service to him whom it fits.',
        'I would fain say something, not so much concerning the Chinese and Sandwich Islanders as you who read these pages, who are said to live in New England; something about your condition, especially your outward condition or circumstances in this world, in this town, what it is, whether it is necessary that it be as bad as it is, whether it cannot be improved as well as not. I have travelled a good deal in Concord; and everywhere, in shops, and offices, and fields, the inhabitants have appeared to me to be doing penance in a thousand remarkable ways.',
        '…',
        'The mass of men lead lives of quiet desperation. What is called resignation is confirmed desperation. From the desperate city you go into the desperate country, and have to console yourself with the bravery of minks and muskrats. A stereotyped but unconscious despair is concealed even under what are called the games and amusements of mankind. There is no play in them, for this comes after work. But it is a characteristic of wisdom not to do desperate things.',
      ],
      [
        'Chapter II · Where I Lived, and What I Lived For',
        'At a certain season of our life we are accustomed to consider every spot as the possible site of a house. I have thus surveyed the country on every side within a dozen miles of where I live. In imagination I have bought all the farms in succession, for all were to be bought, and I knew their price. I walked over each farmer’s premises, tasted his wild apples, discoursed on husbandry with him, took his farm at his price, at any price, mortgaging it to him in my mind; even put a higher price on it,—took everything but a deed of it,—took his word for his deed, for I dearly love to talk,—cultivated it, and him too to some extent, I trust, and withdrew when I had enjoyed it long enough, leaving him to carry it on.',
        'This experience entitled me to be regarded as a sort of real-estate broker by my friends. Wherever I sat, there I might live, and the landscape radiated from me accordingly. What is a house but a sedes, a seat?—better if a country seat. I discovered many a site for a house not likely to be soon improved, which some might have thought too far from the village, but to my eyes the village was too far from it. Well, there I might live, I said; and there I did live, for an hour, a summer and a winter life; saw how I could let the years run off, buffet the winter through, and see the spring come in. The future inhabitants of this region, wherever they may place their houses, may be sure that they have been anticipated.',
        '…',
        'Every morning was a cheerful invitation to make my life of equal simplicity, and I may say innocence, with Nature herself. I have been as sincere a worshipper of Aurora as the Greeks. I got up early and bathed in the pond; that was a religious exercise, and one of the best things which I did. They say that characters were engraven on the bathing tub of king Tching-thang to this effect: “Renew thyself completely each day; do it again, and again, and forever again.” I can understand that. Morning brings back the heroic ages.',
        '…',
        'I went to the woods because I wished to live deliberately, to front only the essential facts of life, and see if I could not learn what it had to teach, and not, when I came to die, discover that I had not lived. I did not wish to live what was not life, living is so dear; nor did I wish to practise resignation, unless it was quite necessary. I wanted to live deep and suck out all the marrow of life, to live so sturdily and Spartan-like as to put to rout all that was not life, to cut a broad swath and shave close, to drive life into a corner, and reduce it to its lowest terms, and, if it proved to be mean, why then to get the whole and genuine meanness of it, and publish its meanness to the world; or if it were sublime, to know it by experience, and be able to give a true account of it in my next excursion. For most men, it appears to me, are in a strange uncertainty about it, whether it is of the devil or of God, and have somewhat hastily concluded that it is the chief end of man here to “glorify God and enjoy him forever.”',
        'Still we live meanly, like ants; though the fable tells us that we were long ago changed into men; like pygmies we fight with cranes; it is error upon error, and clout upon clout, and our best virtue has for its occasion a superfluous and evitable wretchedness. Our life is frittered away by detail. An honest man has hardly need to count more than his ten fingers, or in extreme cases he may add his ten toes, and lump the rest. Simplicity, simplicity, simplicity! I say, let your affairs be as two or three, and not a hundred or a thousand; instead of a million count half a dozen, and keep your accounts on your thumb nail.',
      ],
      [
        'Chapter III · Solitude',
        'This is a delicious evening, when the whole body is one sense, and imbibes delight through every pore. I go and come with a strange liberty in Nature, a part of herself. As I walk along the stony shore of the pond in my shirt sleeves, though it is cool as well as cloudy and windy, and I see nothing special to attract me, all the elements are unusually congenial to me. The bullfrogs trump to usher in the night, and the note of the whip-poor-will is borne on the rippling wind from over the water.',
        'Sympathy with the fluttering alder and poplar leaves almost takes away my breath; yet, like the lake, my serenity is rippled but not ruffled. These small waves raised by the evening wind are as remote from storm as the smooth reflecting surface. Though it is now dark, the wind still blows and roars in the wood, the waves still dash, and some creatures lull the rest with their notes. The repose is never complete. The wildest animals do not repose, but seek their prey now; the fox, and skunk, and rabbit, now roam the fields and woods without fear. They are Nature’s watchmen,—links which connect the days of animated life.',
        'When I return to my house I find that visitors have been there and left their cards, either a bunch of flowers, or a wreath of evergreen, or a name in pencil on a yellow walnut leaf or a chip. They who come rarely to the woods take some little piece of the forest into their hands to play with by the way, which they leave, either intentionally or accidentally. One has peeled a willow wand, woven it into a ring, and dropped it on my table. I could always tell if visitors had called in my absence, either by the bended twigs or grass, or the print of their shoes, and generally of what sex or age or quality they were by some slight trace left, as a flower dropped, or a bunch of grass plucked and thrown away, even as far off as the railroad, half a mile distant, or by the lingering odor of a cigar or pipe. Nay, I was frequently notified of the passage of a traveller along the highway sixty rods off by the scent of his pipe.',
        'There is commonly sufficient space about us. Our horizon is never quite at our elbows. The thick wood is not just at our door, nor the pond, but somewhat is always clearing, familiar and worn by us, appropriated and fenced in some way, and reclaimed from Nature. For what reason have I this vast range and circuit, some square miles of unfrequented forest, for my privacy, abandoned to me by men? My nearest neighbor is a mile distant, and no house is visible from any place but the hill-tops within half a mile of my own.',
        'I have my horizon bounded by woods all to myself; a distant view of the railroad where it touches the pond on the one hand, and of the fence which skirts the woodland road on the other. But for the most part it is as solitary where I live as on the prairies. It is as much Asia or Africa as New England. I have, as it were, my own sun and moon and stars, and a little world all to myself. At night there was never a traveller passed my house, or knocked at my door, more than if I were the first or last man; unless it were in the spring, when at long intervals some came from the village to pout,—they plainly fished much more in the Walden Pond of their own natures, and baited their hooks with darkness,—but they soon retreated, usually with light baskets, and left “the world to darkness and to me,” and the black kernel of the night was never profaned by any human neighborhood.',
      ],
    ],
  },
];

function sampleBook({ slug, title, authors, language, subjects, coverAccent, description, format }: Sample): BookRecord {
  const localPath = BUNDLED_PREFIX + slug;
  return {
    id: 'local:bundled-' + slug, source: 'local', sourceId: 'bundled-' + slug,
    localPath, title, authors: [...authors], language, subjects: [...subjects], coverAccent, description,
    formats: { [format]: localPath },
    copyright: {
      tier: 'local_user', label: '内置典藏', licenseName: '公版示例书', readableInApp: true,
      attributionUrl: '', notice: '随应用内置的公版离线示例书籍，仅保存在本机。',
    },
  };
}

export function getBundledSampleBooks(): BookRecord[] {
  return samples.map(sampleBook);
}

export function getBundledBookContent(bookIdOrPath: string): LoadedBookContent | null {
  const sample = samples.find(({ slug }) => bookIdOrPath === BUNDLED_PREFIX + slug || bookIdOrPath === 'local:bundled-' + slug);
  if (!sample) return null;
  const book = sampleBook(sample);
  const chapters = sample.chapters.map(([title, ...paragraphs], index) => {
    const plainText = paragraphs.join('\n');
    const html = paragraphs.map(p => '<p>' + p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</p>').join('');
    const wordCount = plainText.match(/\p{Script=Han}|[\p{Script=Latin}\p{N}]+(?:['’\-][\p{Script=Latin}\p{N}]+)*/gu)?.length ?? 0;
    return { id: 'chapter-' + index, index, title, html, plainText, wordCount };
  });
  return {
    bookId: book.id, source: 'local', format: 'chapters', title: book.title, authors: book.authors,
    language: book.language, chapters, startChapterIndex: 0, fromCache: true, cachedAt: new Date().toISOString(),
    totalWords: chapters.reduce((total, chapter) => total + chapter.wordCount, 0),
  };
}

export function withMissingBundledBooks(library: LibraryEntry[]): LibraryEntry[] {
  const ids = new Set(library.map(entry => entry.book.id));
  const now = new Date().toISOString();
  const additions = getBundledSampleBooks().filter(book => !ids.has(book.id)).map(book => ({
    book, cached: true, minutesRead: 0, addedAt: now, finished: false,
    progress: { bookId: book.id, chapterIndex: 0, scrollFraction: 0, percent: 0, updatedAt: now },
  }));
  return [...library, ...additions];
}

// 本地导入和内置书采用相同的可编辑字段，禁止通过补丁替换路径、来源或进度。
export function updateEntryMetadata(entry: LibraryEntry, patch: UpdateBookMetaInput): LibraryEntry {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('无效的书籍信息');
  function trim(value: string, limit?: number): string {
    if (typeof value !== 'string' || value.includes('\0')) throw new TypeError('无效的书籍信息');
    const text = value.trim();
    return limit && text.length > limit ? Array.from(text).slice(0, limit).join('') : text;
  }
  function list(values: string[], limit?: number): string[] {
    if (!Array.isArray(values)) throw new TypeError('无效的书籍信息');
    return values.map(value => trim(value, limit)).filter(Boolean);
  }
  const book = { ...entry.book };
  if (patch.title !== undefined) {
    book.title = trim(patch.title, 200);
    if (!book.title) throw new TypeError('书名不能为空');
  }
  if (patch.authors !== undefined) book.authors = list(patch.authors).slice(0, 10);
  if (patch.subjects !== undefined) book.subjects = [...new Set(list(patch.subjects, 24))].slice(0, 12);
  if (patch.description !== undefined) book.description = trim(patch.description, 2000);
  return { ...entry, book };
}
