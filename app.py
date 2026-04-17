"""
扫地机器人智能客服 - Streamlit 前端
使用方式：streamlit run app.py
"""

import sys
import os

# 将项目根目录加入 Python 路径，确保能正确导入项目模块
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# 检查关键依赖是否已安装
try:
    from langchain_openai import ChatOpenAI
    LANGCHAIN_OPENAI_AVAILABLE = True
except ImportError:
    LANGCHAIN_OPENAI_AVAILABLE = False

import streamlit as st

# ─────────────────────────── 页面配置 ───────────────────────────
st.set_page_config(
    page_title="扫地机器人智能客服",
    page_icon="🤖",
    layout="wide",
    initial_sidebar_state="expanded",
)

# ─────────────────────────── 自定义 CSS ───────────────────────────
st.markdown("""
<style>
/* 整体背景 - 改为深灰色，提高对比度 */
.stApp {
    background: #1e1e1e;
}

/* 聊天消息气泡 - 提高对比度 */
.user-bubble {
    background: linear-gradient(135deg, #4a6ee0 0%, #6a3db1 100%);
    color: white;
    border-radius: 18px 18px 4px 18px;
    padding: 14px 18px;
    margin: 8px 0;
    max-width: 80%;
    margin-left: auto;
    box-shadow: 0 4px 12px rgba(74,110,224,0.4);
    font-size: 15px;
    line-height: 1.5;
    font-weight: 500;
}

.assistant-bubble {
    background: #0a1a3d;
    color: #ffffff;
    border-radius: 18px 18px 18px 4px;
    padding: 14px 18px;
    margin: 8px 0;
    max-width: 85%;
    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
    border-left: 4px solid #4a6ee0;
    font-size: 15px;
    line-height: 1.6;
    font-weight: 400;
}

/* 增强聊天消息容器内文本可读性 */
.stChatMessage {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}
.stChatMessage p {
    margin-bottom: 8px;
}
.stChatMessage p:last-child {
    margin-bottom: 0;
}

/* 侧边栏样式 */
[data-testid="stSidebar"] {
    background: linear-gradient(180deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%);
}
[data-testid="stSidebar"] * {
    color: #e0e0e0 !important;
}
[data-testid="stSidebar"] h1, 
[data-testid="stSidebar"] h2, 
[data-testid="stSidebar"] h3 {
    color: #fff !important;
}

/* 标题区域 */
.main-title {
    text-align: center;
    background: linear-gradient(135deg, #4a6ee0 0%, #6a3db1 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    font-size: 2.2rem;
    font-weight: 800;
    margin-bottom: 6px;
    text-shadow: 0 2px 4px rgba(0,0,0,0.1);
}

.sub-title {
    text-align: center;
    color: #cccccc;
    font-size: 1rem;
    margin-bottom: 24px;
    font-weight: 400;
}

/* 状态指示器 */
.status-online {
    display: inline-block;
    width: 10px;
    height: 10px;
    background: #4caf50;
    border-radius: 50%;
    margin-right: 8px;
    box-shadow: 0 0 8px #4caf50;
    animation: pulse 2s infinite;
}
@keyframes pulse {
    0%   { box-shadow: 0 0 0 0 rgba(76,175,80,0.7); }
    70%  { box-shadow: 0 0 0 8px rgba(76,175,80,0); }
    100% { box-shadow: 0 0 0 0 rgba(76,175,80,0); }
}

/* 快捷问题按钮 */
.stButton > button {
    border-radius: 20px;
    border: 2px solid #4a6ee0;
    color: #4a6ee0;
    background: transparent;
    transition: all 0.2s;
    font-size: 0.85rem;
    padding: 6px 14px;
    font-weight: 600;
}
.stButton > button:hover {
    background: #4a6ee0;
    color: white;
    box-shadow: 0 4px 12px rgba(74,110,224,0.5);
}

/* 输入框增强 */
.stChatInput > div > div {
    border: 2px solid #d1d5db !important;
    border-radius: 12px !important;
    background: white !important;
}
.stChatInput > div > div:focus-within {
    border-color: #4a6ee0 !important;
    box-shadow: 0 0 0 3px rgba(74,110,224,0.2) !important;
}

/* 滚动条样式 */
::-webkit-scrollbar {
    width: 8px;
}
::-webkit-scrollbar-track {
    background: #f1f1f1;
    border-radius: 4px;
}
::-webkit-scrollbar-thumb {
    background: #c1c1c1;
    border-radius: 4px;
}
::-webkit-scrollbar-thumb:hover {
    background: #a1a1a1;
}

/* 覆盖 Streamlit 内置聊天消息样式 - 提高对比度 */
.stChatMessage[data-testid="chatMessage"] {
    margin: 12px 0;
}
.stChatMessage[data-testid="chatMessage"][aria-label*="Assistant"] {
    background: #0a1a3d !important;
    color: #ffffff !important;
    border-radius: 18px 18px 18px 4px !important;
    padding: 16px 20px !important;
    box-shadow: 0 4px 16px rgba(0,0,0,0.2) !important;
    border-left: 4px solid #4a6ee0 !important;
    max-width: 85% !important;
    font-size: 15px !important;
    line-height: 1.6 !important;
}
.stChatMessage[data-testid="chatMessage"][aria-label*="User"] {
    background: linear-gradient(135deg, #4a6ee0 0%, #6a3db1 100%) !important;
    color: white !important;
    border-radius: 18px 18px 4px 18px !important;
    padding: 16px 20px !important;
    box-shadow: 0 4px 16px rgba(74,110,224,0.4) !important;
    max-width: 80% !important;
    margin-left: auto !important;
    font-size: 15px !important;
    line-height: 1.5 !important;
}
</style>
""", unsafe_allow_html=True)


# ─────────────────────────── 初始化 Session State ───────────────────────────
if "messages" not in st.session_state:
    st.session_state.messages = []

if "agent" not in st.session_state:
    st.session_state.agent = None

if "agent_ready" not in st.session_state:
    st.session_state.agent_ready = False

if "agent_error" not in st.session_state:
    st.session_state.agent_error = None


# ─────────────────────────── Agent 懒加载 ───────────────────────────
@st.cache_resource(show_spinner=False)
def load_agent():
    """加载 ReactAgent（全局缓存，只初始化一次）"""
    from agent.react_agent import ReactAgent
    return ReactAgent()


# ─────────────────────────── 侧边栏 ───────────────────────────
with st.sidebar:
    st.markdown("## 🤖 智能客服助手")
    st.markdown("---")

    # 检查关键依赖
    if not LANGCHAIN_OPENAI_AVAILABLE:
        st.error("""
        **❌ 缺少关键依赖 `langchain-openai`**
        
        请运行以下命令安装：
        ```bash
        pip install langchain-openai
        ```
        
        安装后请**重启 Streamlit**。
        """)
        st.stop()

    # Agent 初始化控制
    st.markdown("### ⚙️ 系统状态")

    if not st.session_state.agent_ready:
        if st.button("🚀 启动 AI 助手", use_container_width=True):
            with st.spinner("正在加载 AI 模型，请稍候..."):
                try:
                    st.session_state.agent = load_agent()
                    st.session_state.agent_ready = True
                    st.session_state.agent_error = None
                    st.success("✅ AI 助手已就绪！")
                    st.rerun()
                except Exception as e:
                    st.session_state.agent_error = str(e)
                    st.error(f"❌ 启动失败：{e}")
    else:
        st.markdown('<span class="status-online"></span>**AI 助手运行中**', unsafe_allow_html=True)
        if st.button("🔄 重启助手", use_container_width=True):
            st.cache_resource.clear()
            st.session_state.agent = None
            st.session_state.agent_ready = False
            st.rerun()

    if st.session_state.agent_error:
        st.error(f"错误：{st.session_state.agent_error}")

    st.markdown("---")

    # 功能说明
    st.markdown("### 📋 功能支持")
    features = [
        "🔍 产品使用问题解答",
        "🛠️ 故障诊断与修复",
        "🧹 维护保养建议",
        "🛒 选购推荐指导",
        "📊 个人使用报告生成",
        "☁️ 天气与保养关联分析",
    ]
    for f in features:
        st.markdown(f"- {f}")

    st.markdown("---")

    # 清空对话
    if st.button("🗑️ 清空对话记录", use_container_width=True):
        st.session_state.messages = []
        st.rerun()

    st.markdown("---")
    st.markdown(
        '<div style="font-size:0.75rem;color:#aaa;text-align:center;">'
        '基于 LangChain + ChromaDB<br>通义千问 qwen3-max 驱动'
        '</div>',
        unsafe_allow_html=True,
    )


# ─────────────────────────── 主界面标题 ───────────────────────────
st.markdown('<div class="main-title">🤖 扫地机器人智能客服</div>', unsafe_allow_html=True)
st.markdown('<div class="sub-title">专业解答使用、保养、故障排除及选购问题</div>', unsafe_allow_html=True)

# ─────────────────────────── 快捷问题 ───────────────────────────
st.markdown("**💡 快捷提问：**")
quick_cols = st.columns(3)
quick_questions = [
    "扫地机器人如何清洁维护？",
    "机器人反复迷路怎么办？",
    "帮我生成一份使用报告",
    "当前天气适合保养吗？",
    "小户型适合哪款扫地机？",
    "毛发缠绕主刷如何处理？",
]
for i, q in enumerate(quick_questions):
    with quick_cols[i % 3]:
        if st.button(q, key=f"quick_{i}"):
            st.session_state._quick_input = q

st.markdown("---")

# ─────────────────────────── 聊天历史展示 ───────────────────────────
chat_container = st.container()
with chat_container:
    if not st.session_state.messages:
        st.markdown(
            """
            <div style="text-align:center;padding:40px 0;color:#aaa;">
                <div style="font-size:3rem;">🤖</div>
                <div style="margin-top:12px;font-size:1rem;">
                    你好！我是扫地机器人智能客服<br>
                    请在下方输入框提问，或点击上方快捷问题
                </div>
                <div style="margin-top:8px;font-size:0.85rem;color:#ccc;">
                    请先点击左侧「启动 AI 助手」按钮初始化模型
                </div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    else:
        for msg in st.session_state.messages:
            with st.chat_message(msg["role"], avatar="👤" if msg["role"] == "user" else "🤖"):
                st.markdown(msg["content"])


# ─────────────────────────── 输入框 & 发送逻辑 ───────────────────────────
# 处理快捷问题点击
default_input = ""
if hasattr(st.session_state, "_quick_input"):
    default_input = st.session_state._quick_input
    del st.session_state._quick_input

user_input = st.chat_input(
    placeholder="请输入您的问题，例如：扫地机器人总是撞墙怎么办？",
    disabled=not st.session_state.agent_ready,
) or default_input

if user_input and user_input.strip():
    query = user_input.strip()

    # 追加用户消息到历史
    st.session_state.messages.append({"role": "user", "content": query})

    # 显示用户消息
    with st.chat_message("user", avatar="👤"):
        st.markdown(query)

    # 调用 Agent 流式输出
    with st.chat_message("assistant", avatar="🤖"):
        if not st.session_state.agent_ready or st.session_state.agent is None:
            answer = "⚠️ AI 助手尚未启动，请先点击左侧「启动 AI 助手」按钮。"
            st.warning(answer)
        else:
            response_placeholder = st.empty()
            full_response = ""
            try:
                with st.spinner("🤔 思考中..."):
                    # 使用流式生成器逐步输出
                    gen = st.session_state.agent.execute_stream(query)
                    # 拿第一个 chunk 后取消 spinner，开始展示
                    first_chunk = next(gen, None)

                if first_chunk is not None:
                    full_response = first_chunk
                    response_placeholder.markdown(full_response + "▌")
                    for chunk in gen:
                        full_response += chunk
                        response_placeholder.markdown(full_response + "▌")
                    response_placeholder.markdown(full_response)
                else:
                    full_response = "（模型无返回，请重试）"
                    response_placeholder.markdown(full_response)

            except Exception as e:
                full_response = f"❌ 调用出错：{str(e)}\n\n请检查 DASHSCOPE_API_KEY 环境变量是否已配置。"
                response_placeholder.error(full_response)

    # 追加助手回复到历史
    st.session_state.messages.append({"role": "assistant", "content": full_response})

# ─────────────────────────── 底部提示 ───────────────────────────
if not st.session_state.agent_ready:
    st.info(
        "💡 **使用前请先启动 AI 助手**：点击左侧侧边栏中的「🚀 启动 AI 助手」按钮。\n\n"
        "首次启动会加载模型与向量库，可能需要 10~30 秒，请耐心等待。",
        icon="ℹ️",
    )
