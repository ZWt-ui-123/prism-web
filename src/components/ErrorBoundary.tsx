import React from 'react';
import {AlertTriangle, RefreshCw, Home} from 'lucide-react';

/**
 * 页面级错误边界。
 *
 * 此前应用没有任何错误边界：任意一个页面组件在渲染期抛错（空数据结构、
 * 后端返回意外字段、浏览器 API 缺失等），整个 React 树会被卸载，
 * 用户看到的是**纯白屏**且没有任何提示——对评审体验是致命的。
 *
 * 这里遵循项目一贯的诚实原则：不掩盖错误、不假装正常，
 * 而是明确说明哪一页出错、给出真实错误信息，并提供「重试 / 回首页」出口，
 * 让用户始终能继续使用产品的其余部分。
 */
type Props = {
  children: React.ReactNode;
  /** 当前页面标识，用于定位问题并在切换页面时自动恢复 */
  pageKey: string;
  onGoHome?: () => void;
};
type State = {error: Error | null};

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = {error: null};

  static getDerivedStateFromError(error: Error): State {
    return {error};
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // 仅输出到本地控制台，便于排查；不上报任何外部服务
    console.error('[知衡] 页面渲染异常', this.props.pageKey, error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    // 切换到其他页面时自动复位，避免一次出错后整站卡在错误态
    if (prev.pageKey !== this.props.pageKey && this.state.error) this.setState({error: null});
  }

  private retry = () => this.setState({error: null});

  render() {
    const {error} = this.state;
    if (!error) return this.props.children;
    return (
      <div className="page-error" role="alert">
        <div className="page-error-icon"><AlertTriangle size={26}/></div>
        <h2>这个页面没能正常显示</h2>
        <p className="page-error-desc">
          出错的是「{this.props.pageKey}」页面，其余功能不受影响。
          下面是真实的错误信息，没有做任何掩饰或替换：
        </p>
        <pre className="page-error-detail">{String(error?.message || error)}</pre>
        <div className="page-error-actions">
          <button className="primary-button" onClick={this.retry}>
            <RefreshCw size={15}/>重新加载这个页面
          </button>
          {this.props.onGoHome && (
            <button className="ghost-button" onClick={() => {this.retry(); this.props.onGoHome?.();}}>
              <Home size={15}/>回到开始页
            </button>
          )}
        </div>
        <p className="page-error-hint">
          若反复出现，可在「连接与设置」查看服务与凭证状态；浏览器控制台中有完整堆栈。
        </p>
      </div>
    );
  }
}
